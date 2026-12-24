# Switchboard V5 Technical Design

## Data Flow
```
Google Calendar API ─┐
tasks / resume notes ├─> loadContext(userId, date): DirectorContext (plain object)
settings / history ──┘        │
body ingest (Shortcut) ───────┘
        │
        v
buildPrompt(ctx): {system, user}          (pure, src/core)
        │
        v
llm.generatePlan(prompt): unknown JSON     (adapter: anthropic | mock)
        │
        v
parsePlan(json) -> validatePlan(plan, ctx): Plan  (pure: zod + sanitizeBlocks + fixed-event check)
        │   invalid after repair -> retry once with error list, then fail loudly
        v
plans table (userId, date, version, plan jsonb)
        │
        v
Today UI / push notifications
```
The core rule: everything between `DirectorContext` and `Plan` is pure TypeScript in `src/core` with no I/O, so it can be tested with fixtures and run from a script.

## Stack
- **Next.js (App Router) + TypeScript strict**, deployed on Vercel. One codebase for UI and API routes; installable as a PWA so it lives on the home screen.
- **Postgres via Drizzle ORM**, hosted on Neon. Code only depends on `DATABASE_URL`.
- **Auth.js (NextAuth v5)** with the Google provider: `openid email profile https://www.googleapis.com/auth/calendar.readonly`, `access_type=offline`, `prompt=consent`. Refresh tokens encrypted at rest (AES-256-GCM, key in `TOKEN_ENC_KEY`).
- **Anthropic SDK** for the Director. Model from env (`DIRECTOR_MODEL`, default `claude-sonnet-5-5`; `CHEAP_MODEL` default `claude-haiku-4-5-20251001` for onboarding drafts). Structured output via a single tool with the Plan JSON schema. Prompt-cache the static system prompt.
- **web-push** with VAPID keys. iOS needs the app added to the Home Screen for push.
- **Scheduler**: an external cron (default a Cloudflare Worker cron trigger, free) calls `POST /api/tick` every 5 minutes with `CRON_SECRET`. Vercel Hobby cron is too coarse for per-user wake times.
- Alternative: Supabase (Postgres + auth + pg_cron in one). Tradeoff: fewer services, but its Google provider-token refresh handling is clunkier and free projects pause when idle.

## File Layout
```
src/
  core/                      pure logic, no imports from adapters, db, next, or react
    types.ts                 DirectorContext, Plan, Block, Task, Settings, BodyData, DayRecord
    plan-schema.ts           zod schema for Plan + JSON schema export for the LLM tool
    prompt.ts                buildPrompt(ctx) generalized from v4 buildPrompt/BASE_RULES
    validate.ts              sanitizeBlocks (ported) + validatePlan (fixed events, bounds, ids)
    body.ts                  parseBody (ported from v4, same keys)
    history.ts               scorecard + recentTruth (ported)
    time.ts                  timezone-safe date helpers (date-fns-tz); user TZ from settings
    onboarding.ts            five-minute setup defaults + gap-question picker (one per shutdown)
    capture.ts               buildCapturePrompt(text, places, tasks) + parse/validate into draft tasks
    errands.ts               orderStops(stops, travelTimes, hours, deps): pure nearest-neighbor + constraint check; the Director gets the ordered route as a hint, validatePlan checks hours and deps
    rules-learn.ts           suggestRules(outcomes, notes, edits): candidate rules for one-tap accept
    drive.ts                 drive level -> buffer %, stretch-task count, prompt wording
    food.ts                  nutrients, barcodes, Open Food Facts normalizing, kinds, quick picks (with time of day), estimate and label prompts + parsing
    nutrition.ts             daily calorie and macro targets from the user's food goals (T13)
  adapters/
    calendar/{google.ts,mock.ts,index.ts}   listEvents(user, from, to): CalEvent[]
    llm/{anthropic.ts,mock.ts,index.ts}     complete(prompt, schema): unknown; completeJson takes images
    food/{openfoodfacts.ts,mock.ts,index.ts} product lookup by barcode
    push.ts                  sendPush(subscription, payload)
    crypto.ts                encrypt/decrypt refresh tokens
  server/
    db/schema.ts             Drizzle tables (all defined in T0)
    db/client.ts
    repos/*.ts               one file per table group; only place SQL lives
    director.ts              generatePlan(userId, date, opts) = load -> prompt -> llm -> validate -> save
    usage.ts                 per-user daily cap + monthly budget guard
    tick.ts                  runTick(now): idempotent scheduled work for all users
    food.ts                  barcode lookup through the cache, foods, meals, the food log, estimates
  app/                       Next.js routes and UI
    (app)/today, tasks, food, log, notes, shutdown, settings, onboarding
    api/tick, api/ingest/body, api/ingest/capture, api/capture, api/plan, api/import, api/export, api/auth/[...nextauth]
  ui/                        components; design tokens ported from v4
scripts/plan-demo.ts         run the Director on fixtures from the CLI
tests/fixtures/              calendar days, task lists, histories, v4 export sample
```

## Database Tables
`users`, `accounts` (Auth.js, encrypted refresh token), `invites` (code, uses_left), `settings` (user_id, tz, wake, bed_target, day_end, drive enum steady|ambitious|all_out, areas jsonb, rules text[], priorities text[], reading jsonb, nudges bool), `places` (user_id, name, kind, address, tags text[], hours jsonb), `travel_times` (user_id, from_place, to_place, minutes, mode), `tasks` (adds place_id, depends_on task id, fallback_place_ids, window_start/end, kind errand|work|personal), `rule_suggestions` (user_id, text, source, status pending|accepted|dismissed), `captures` (user_id, raw_text, parsed jsonb, status), `resume_notes` (user_id, area, note, updated_at), `plans` (user_id, date, version, plan jsonb, model, created_at; unique user_id+date+version), `days` (user_id, date, gate jsonb, body jsonb, outcomes jsonb keyed by block index, reflection jsonb, energy, bedtime, notes, experiment), `push_subscriptions`, `ingest_tokens` (hashed), `llm_usage` (user_id, date, calls, input_tokens, output_tokens, est_cost_usd), `tick_log` (user_id, kind, date; unique) for idempotency. Food (T12): `food_products` (barcode, product jsonb, fetched_at; shared by all users), `foods` (user_id, name, brand, barcode unique per user, image, serving, nutrients jsonb, kind, uses, last_used_at), `meals` (user_id, name, items jsonb of food id + servings), `food_log` (user_id, date, time, title, items jsonb, totals jsonb, source, meal_id). T13 adds `settings.nutrition` (food goals jsonb), `settings.meal_nudges`, and `days.training` (a day's training or rest override).

## Key Interfaces
```ts
// src/core
buildPrompt(ctx: DirectorContext, opts?: { fromNow?: string; note?: string }): { system: string; user: string }
validatePlan(raw: unknown, ctx: DirectorContext): { ok: true; plan: Plan; repairs: string[] } | { ok: false; errors: string[] }
parseBody(text: string): BodyData
scorecard(history: DayRecord[]): { lines: string[] }

// src/server
generatePlan(userId: string, date: string, opts?: { fromNow?: boolean; note?: string }): Promise<Plan>
runTick(now: Date): Promise<{ planned: number; pushed: number; skipped: number }>

// adapters
listEvents(userId: string, from: Date, to: Date): Promise<CalEvent[]>
completeJson(prompt: { system: string; user: string }, schema: JsonSchema): Promise<unknown>
```

## Build Order
See TASKS.md. Walking skeleton first: T0 scaffolds everything with mocks, T1 makes `npm run plan:demo` print a valid plan from fixtures. Everything after plugs real I/O into that path.

## Failure Modes
| What breaks | Behavior |
|---|---|
| Model returns invalid or overlapping blocks | `validatePlan` repairs what it can (v4 sanitizeBlocks rules), retries once with the error list, then shows the last good plan with a "planning failed" banner. Never save an unvalidated plan. |
| Model invents a task id or deadline | Drop the taskId, keep the block, log a repair. |
| Google token revoked or expired | Mark account `needs_reauth`, show a reconnect banner, plan from tasks only with a heads-up. |
| Calendar API rate limit or outage | Use the last cached events for that date (cache per user per date), flag in heads-up. |
| LLM cap or budget hit | No new generation; keep yesterday-style manual timeline and say why. Fail closed on the global budget. |
| Tick runs twice or late | `tick_log` unique key makes each job run once per user per day; late ticks still run if within 60 min. |
| Body ingest malformed | Return 400 with which keys parsed; never overwrite good data with empty. |
| Timezones / DST | All scheduling math in the user's IANA tz via date-fns-tz; DST fixtures in tests. |
| Push subscription gone (410) | Delete the subscription silently. |
| Brain dump mentions an unknown place | Create the task with a "new place" marker; confirm screen asks for a name and rough travel time from home, saved for next time. |
| Errand stop fails mid-run | "Didn't Work" outcome + one-line note -> replan from now, starting at that stop's place; fallback place used if one was given. |
| Route violates hours or a dependency | `validatePlan` rejects it; retry with the specific violation listed. |
