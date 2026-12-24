# Switchboard V5 Tasks

One task per cloud session, each ending in a PR. Tasks marked **Parallel OK** can run in separate sessions at the same time once their dependencies are merged.

## T0 Scaffold (Walking Skeleton)
Depends on: nothing
- [x] Next.js App Router + TS strict, ESLint, Prettier, Vitest, Playwright, GitHub Actions CI running lint, typecheck, test, build
- [x] Full Drizzle schema from DESIGN.md (all tables now, so later tasks don't collide on migrations) + first migration
- [x] `MOCK_MODE=1` path: mock calendar and LLM adapters, seed script with a demo user and fixtures
- [x] Empty routes for every page and API in DESIGN.md's layout, each rendering a placeholder
- [x] `.env.example` with every variable from DESIGN.md
Done when: CI is green and `npm run dev` with `MOCK_MODE=1` shows the placeholder Today page.
Deferred: migrate/seed not yet run against a real Postgres; Playwright smoke spec written but not in CI (see DECISIONS.md).

## T1 Port The Director Core
Depends on: T0
- [x] `src/core` types, plan schema (zod + JSON schema), `prompt.ts`, `validate.ts`, `body.ts`, `history.ts`, `time.ts`, ported from v4 (`BASE_RULES`, `buildPrompt`, `sanitizeBlocks`, `parseBody`, `scorecard`, `recentTruth`)
- [x] Generalize: areas, rules, wake/bed/day-end, reading, and the user's name come from `DirectorContext`, not constants
- [x] `validatePlan` adds checks v4 lacked: every timed calendar event present at its exact time, all blocks inside wake..dayEnd, unknown taskIds dropped
- [x] `scripts/plan-demo.ts` with 3 fixtures: a student weekday, a light Friday, a Saturday game day
- [x] Tests: overlap repair, fixed event wins over task, fixed event missing gets reinserted or fails, DST day, every parseBody key including alarm keys and units like "8,123 steps"
Done when: `npm run plan:demo -- --fixture student-weekday` prints a valid plan in mock mode, and with a real key when `ANTHROPIC_API_KEY` is set.
**Riskiest-assumption test happens after this task** (see SPEC.md).
Deferred: real-model plan:demo run (by hand); Drive-based buffers in T11; replan merge into saved plan in T4.

## T2 Five-Minute Onboarding
Depends on: T1. **Parallel OK** with T3.
- [x] Onboarding pages, five minutes max: calendar picks, wake/bed/day-end, areas (preset chips plus custom), home and 2-3 regular places with rough travel times, Drive level, optional first brain dump
- [x] `src/core/onboarding.ts`: sensible defaults for anything skipped; gap-question picker that chooses the single most useful missing fact to ask at shutdown
- [x] v4 import: `/api/import` accepts a v4 JSON export (schema 4) and maps profile, settings.rules, tasks, plans, days, resume notes; test with a fixture export
Done when: a new mock user can finish onboarding and get a plan, and the v4 fixture imports cleanly.
Deferred: onboarding brain dump makes one task per line until T11's parser; places are not in the Director prompt until T11; never run against a real v4 export or Google calendar list.

## T3 Auth, Invites, Real Calendar
Depends on: T0. **Parallel OK** with T1/T2.
- [x] Auth.js Google provider with calendar.readonly, offline access, encrypted refresh token storage, token refresh
- [x] Invite-code gate on first sign-in; admin-only page to create codes (admin = `ADMIN_EMAILS` env)
- [x] Google calendar adapter: list calendars, user picks which to include in Settings, list events for a range, per-date cache, `needs_reauth` handling
- [x] Mock-mode sign-in that skips Google
Done when: mock sign-in works end to end and adapter unit tests pass against recorded API responses. PR lists the Google Cloud console steps.
Deferred: real Google sign-in untested until OAuth is set up (docs/google-setup.md); Playwright not run (no browsers); mock calendar ignores calendar selection.

## T4 Director Service
Depends on: T1, T3
- [x] `server/director.ts` generatePlan with one retry on validation failure, versioned saves, "Replan from now" with a note
- [x] `server/usage.ts`: per-user daily cap (default 8 generations), global monthly budget guard (`MONTHLY_LLM_BUDGET_USD`), token and cost logging
- [x] `/api/plan` POST (generate/replan) and GET (latest for date)
Done when: integration test in mock mode covers generate, replan, cap reached, budget reached.
Deferred: no route-level test for /api/plan (needs session); untested against real model and Postgres. (Re-generate now remaps outcomes by title and start.)

## T5 Today View
Depends on: T4
- [x] Port v4 design tokens and layout (light and dark): morning gate (two check-ins, then body step), Now card, timeline with done/partial/skipped/didn't work and reasons (didn't work offers an instant replan from that stop), Top 3, Heads Up, What Changed (learned), daily reading if enabled
- [x] Replan button with optional "what changed" note
Done when: Playwright smoke test walks the gate, marks a block skipped with a reason, and replans in mock mode.
Deferred: none left from T5 (BioCharge, low-body auto-replan, Rebuild The Whole Day, and keeping Didn't Work notes landed in the fix-ups commit).

## T6 Tasks And Resume Notes
Depends on: T0. **Parallel OK** with T4/T5.
- [x] Tasks tab with area filter, quick-capture button, edit sheet (title, area, estimate, due, high, note), complete/undo
- [x] Resume notes tab: one note per area with last-updated time
Done when: CRUD tests pass and the Director context picks them up.
Deferred: v4 Due Soon/Overdue/High chips and capture on every tab; Tasks/Notes UI not clicked through in a browser (no Postgres).

## T7 Log, Shutdown, Data Controls
Depends on: T5
- [x] Shutdown: energy, bedtime, reflection questions, notes, one experiment, plan tomorrow
- [x] Log: 14-day trends, 7-day table, unplanned activity logging
- [x] Export JSON and CSV (same shapes as v4), delete account (removes all rows and revokes the Google token)
Done when: tests cover export shape and full account deletion.
Deferred: v4 per-block close-out list on Shutdown (shows a count and links to Today); real Google revoke untested; body editing on Log stays in Settings.

## T8 Body Ingest
Depends on: T1, T3. **Parallel OK** with T5-T7.
- [x] Per-user ingest token (shown once, hashed in DB, rotatable)
- [x] `POST /api/ingest/body` accepts the v4 string or JSON, merges into today's day record
- [x] Settings page with step-by-step iOS Shortcut instructions (Get Contents of URL, POST, header with token)
Done when: endpoint tests cover good input, partial input, bad token, and never overwriting good values with empty ones.
Deferred: body paste on the morning gate left to T5 (Settings has a paste box); v4 raw/at body fields not stored; Shortcut never run from a real phone.

## T9 PWA, Push, Scheduler
Depends on: T4, T5
- [x] Manifest, icons, service worker, install prompt guidance for iOS
- [x] Web push subscribe/unsubscribe, VAPID keys from env
- [x] `/api/tick` (CRON_SECRET): generate plan at wake minus 15 min, push at wake, opt-in push at block starts, shutdown reminder 60 min before bed target; idempotent via `tick_log`
- [x] Cloudflare Worker cron script in `infra/cron-worker/` that calls `/api/tick` every 5 minutes
Done when: `runTick` tests with a fake clock cover each job, double-runs, and late runs.
Deferred: real web push never sent (mock only logs); cron worker not deployed; non-404/410 send failures logged, not retried.

## T11 Brain Dump, Places, Errands, Learning
Depends on: T4. **Parallel OK** with T5-T8.
- [x] Places and travel-time settings page (add, edit, tags, hours)
- [x] `src/core/capture.ts` + `/api/capture`: free text in, draft tasks out (place, estimate, order, depends_on, fallbacks, window); confirm screen with inline edits; unknown places prompt for a quick add
- [x] `/api/ingest/capture` for a Siri Shortcut ("Hey Siri, Switchboard") using the same per-user token as body ingest; captures land in a pending list
- [x] `src/core/errands.ts` orderStops + validatePlan checks for hours and dependencies
- [x] `src/core/rules-learn.ts`: rule suggestions from skips, edits, and replan notes; accept/dismiss UI on Shutdown
- [x] `src/core/drive.ts` wired into the prompt and buffer math
- [x] Fixture and tests: the PreCheck day (first location fails, Staples fallback, Foodway pharmacy, a different Foodway for fuel) plans in a sensible order, and replans correctly after "didn't work" on stop one
Done when: the PreCheck fixture passes and a brain dump in mock mode becomes a confirmed, routed plan.
Also done: brain dumps handle tasks, time-bound commitments (planned like calendar events, editable guessed duration), and deadlines/exams (study blocks on the days before); Brain Dump button on Today next to Replan.
Deferred: the mock Director does not route errands itself (mock plans are fixtures; routing is proven with a test Director that follows the route hint); the model's capture and routing never run against a real model; no per-day pharmacy-vs-store hours (one set of hours per place).

## UI Cleanup (Oct 14)
- [x] Research brief: competitor planners, iPhone Home Screen app limits, accessibility, adherence (`docs/research.md`)
- [x] Self-hosted fonts, spacing and radius tokens, 44px targets, readable disabled states, dark mode check
- [x] Three tabs with icons and an active state; Settings gear in headers; back links on Places, Shutdown, Setup, Invite Codes
- [x] Today: Now card with progress, Done button, and resume note; current and past blocks marked; unlogged blocks flagged; Brain Dump button
- [x] Tasks grouped in cards with count chips; Resume Notes under Tasks; Log and Shutdown in cards with empty states; Settings folded; onboarding progress bar and sticky actions
- [x] Shutdown logs leftover blocks in place (Done, Partly, Skipped, with Undo)
- [x] Installed app refreshes after time away or a new day; push subscription re-sent daily and renewed when dropped; pushes in the Declarative Web Push format
- [x] Loading, error, and not-found screens with a way back to Today
- [x] Sheets close with a swipe down from the top (not from inside a field), matching the grabber
- [x] Reminder card on Today: explains reminders, then Turn On from a tap; in iPhone Safari, how to install first
- [x] Home Screen badge counts finished blocks not logged yet; an offline page replaces the browser error when a page load fails
Done when: every page reads well at 380px in light and dark, and lint, typecheck, tests, build, and e2e pass.
Deferred: research items 3, 5, 11 (Dynamic Type), 13, and 14 in `docs/research.md`; none of the push, badge, or offline changes were tried on a real iPhone.

## T10 Deploy And Classmates Launch
Depends on: all above
- [x] `DEPLOY.md`: Vercel project, Neon database, env vars, migrations, VAPID keys, Cloudflare cron, custom domain
- [ ] Google Cloud OAuth consent screen: External, Calendar read-only scope, publishing status **In production** while unverified (Testing status expires refresh tokens after 7 days), 100-user cap noted (by hand: steps in `docs/google-setup.md` and DEPLOY.md step 5)
- [x] Privacy page and terms page (plain language, what data is stored, how to delete)
Done when: a new owner can follow DEPLOY.md start to finish without asking questions.
Also done: production deploys run migrations first (`vercel-build`); Settings has Send A Test for notifications; Privacy and Terms are linked from Sign In and Settings.
Deferred: DEPLOY.md was never run against real Vercel, Neon, Google, or Cloudflare accounts from here; the Cloudflare and Google console wording may have shifted.

## T12 Food (Oct 15)
Depends on: T4.
- [x] `src/core/food.ts`: nutrient math, GS1 barcode checks (UPC-A, UPC-E, EAN-8, EAN-13), Open Food Facts normalizing, food kinds (`currentOfKind`), quick picks, estimate prompt, schema, and parsing
- [x] Tables `food_products` (shared barcode cache), `foods`, `meals`, `food_log` (migration 0006)
- [x] Barcode lookup: the user's foods, then the cache, then Open Food Facts (mock product database in mock mode); misses re-checked after a week
- [x] Food tab: today's totals, Scan, Snap, Describe, Log Again row, today's entries, saved meals, My Foods, product photos with credit
- [x] Scanning in the browser on iPhone and Android (ZXing WebAssembly served from the app), typed digits, or a photo of the barcode
- [x] Kinds: scan 93/7 beef with kind "Ground beef" and saved meals use it instead of the 80/20 until you switch back
- [x] Photo and text estimates that match saved foods and saved meals first; confirm screen with servings, Guess tags, and Save To My Foods
- [x] Edit or delete an entry, save an entry as a meal, Undo on every log
- [x] Food data in the JSON export; Privacy and Terms updated
Done when: lint, typecheck, unit, integration, e2e, and build pass, and the Food tab reads well at 380px and 320px in light and dark.
Deferred: Today meal blocks and per-training-day calorie targets; reading a nutrition label from a photo; Apple Health (needs the native shell in DECISIONS.md); the camera and scale station; estimates and scanning never ran against the real model, real Open Food Facts, or a real phone camera from here.

## T13 Food Targets, Smarter Logging, And Reminders (Oct 15)
Depends on: T12.
- [x] `src/core/nutrition.ts`: daily targets from height, weight, age, sex (optional), goal, steps or activity, and training days; protein by body weight, fat by share, carbs the rest; own numbers allowed
- [x] Food Goals page (`/settings/food`) with live targets for training and rest days; US and metric units
- [x] Food tab: calories left and macro bars against targets, a Training Day / Rest Day switch per day, day-by-day navigation back 60 days, logging to a past day, entry time edits, and a 7-day chart with averages
- [x] Log Again learns what you eat at each time of day (last 30 days), counting a new buy of the same kind
- [x] Read The Nutrition Label: a photo fills in a new food; Add And Log in one tap
- [x] Meal reminders (opt-in): a push at the end of each planned meal block unless food was logged, naming what you usually eat then; Log Food on Today's Now card during meals
- [x] Limits: 40 model calls per user per day across features; Open Food Facts reads limited per server and per user; saved-meal links checked for ownership
- [x] First-run guide on the Food tab; app icon shortcut to Log Food
- [x] Independent review fixed: photos served by URL (owner only), AI burst and budget guards, row caps, protein for heavier users, own-number errors, edit rounding, backfill vs reminders, export of goals, setup redirect
Done when: lint, typecheck, unit, integration, e2e, and build pass, and the new screens read well at 380px and 320px in light and dark.
Deferred: weight trend and adjusting targets from it; steps that arrive during the day (targets use the 7-day average); sharing labels a user reads back to Open Food Facts; per-weekday meal times outside the plan.

## Later (V2, Not Now)
Learned task durations, skip-pattern slot scoring, Gmail read-only flags (needs verification), writing the plan to a "Switchboard" Google calendar, bring-your-own-key, alarm mission app, native iPhone shell with Apple Health (plan in `docs/native-app.md`), weight trends adjusting food targets.
