# Switchboard V5

## One-Liner
A personal AI Director that builds each student's day from their calendar, tasks, and history, then tells them what to do next, so switching between school, work, and clubs takes seconds.

## Problem
Students juggling classes, a job or internship, clubs, and intramurals lose time deciding what to do next and re-figuring where they left off. Calendar apps hold fixed events but say nothing about the gaps. Existing AI planners (Motion, Reclaim, Sunsama, Morgen) are priced at $15-35/month for professionals and plan around meetings, not a student's day. Switchboard v4 was a claude.ai artifact built for one person; v5 makes it a real app classmates can sign into.

## Who It's For
High achievers trying to get the most out of every hour, across a range: some want a steady day with breathing room, some want every gap used. A per-user **Drive** setting (Steady / Ambitious / All-Out) controls how tightly the Director packs the day: buffer of about 20% / 12% / 6%, how many stretch tasks get pulled in, and how hard it pushes skipped work. Sleep floor and meals are never cut at any level.

## Getting Info Out Of Their Head
Setup can't be a long form. Three layers instead:
1. **Five-minute start**: connect calendar, wake/bed times, areas, home and 2-3 regular places. Enough for a usable first plan.
2. **Brain dump**: one box (type or iPhone dictation, or a Siri Shortcut) where the user says everything at once, like "get PreCheck, the first place might not have it so Staples is backup, pick up prescriptions at Foodway, get gas at a Foodway with fuel pumps." The Director parses it into tasks with places, time estimates, order, dependencies, and fallbacks, shows them for a quick confirm, then plans.
3. **Learn as you go**: when the user skips, edits, or replans with a reason, the Director proposes a one-tap rule ("Foodway on Elm has no fuel pumps. Save?"). Each shutdown asks at most one question to fill a gap ("How long is campus to Acme?"). Rules build up from real days instead of a blank box.

## Errands And Changing Plans
Errand runs are planned as a route: stops ordered to minimize driving using the user's saved places and travel times, with hours and dependencies respected (pharmacy before it closes, the fuel stop last if it needs a specific location). When a stop fails ("they didn't have it"), one tap on the block marks it **Didn't Work**, asks what happened in a sentence, and replans the rest of the run and the day from the current time and place.

## Core Loop
1. 15 minutes before the user's wake time, the server builds today's plan from Google Calendar, open tasks, resume notes, body data, and the last 14 days of outcomes.
2. At wake time, a push notification opens the morning gate (two check-ins, then body data).
3. The Today view shows one loud "Now" block, the timeline, Top 3, heads-ups, and the optional daily reading.
4. The user marks each block done, partial, or skipped (with a reason). Pushes nudge at block transitions if enabled.
5. When the day changes, "Replan from now" rebuilds the rest of the day.
6. Evening shutdown: energy, reflection, resume notes, plan tomorrow. Outcomes feed tomorrow's plan.

## Riskiest Assumption
The Director only works because v4's user wrote detailed standing rules (travel times, meal constraints, priorities, which workouts are skippable). A classmate starting from a blank rules box will get a generic plan they won't follow. If a guided onboarding can't produce rules good enough that a new user follows most of their first plan, the multi-user app has no point.

### Test
Before building onboarding UI (task T2 in TASKS.md): give 3 classmates only the five-minute start plus one brain dump of their next day, feed that and a real day of their calendar through the ported Director (`npm run plan:demo`), and ask each one whether they would follow the plan. Include one messy multi-stop errand day (like the PreCheck, Staples, two-Foodway run). Go if 2 of 3 say yes with only minor edits. No-go means onboarding needs rule templates by student type before anything else.

## MVP Scope
- Google sign-in (Calendar read-only), invite-code gate, up to 100 users
- Five-minute onboarding (calendar, times, areas, home and regular places, Drive level); everything editable later
- Brain dump capture: text box, iPhone dictation, and a Siri Shortcut endpoint; parsed into tasks with place, estimate, order, dependencies, fallbacks; confirm screen
- Saved places (name, type, address, tags like "has fuel pumps", hours) and a simple travel-time table between them
- Errand routing: the Director orders stops by the travel table and hours; "Didn't Work" block outcome that triggers a replan from now
- Learn as you go: rule suggestions from skips, edits, and replan notes; one gap-filling question per shutdown
- Drive setting (Steady / Ambitious / All-Out)
- Director: daily plan generation, "Replan from now", strict validation of the model's output (no overlaps, fixed events intact, inside wake/day-end)
- Today: morning gate, Now card, timeline, block outcomes with skip reasons, Top 3, heads-ups, "what I changed because of your history", optional daily reading (Bible passage, or off)
- Tasks with quick capture, resume notes per area
- Log and shutdown: reflection, energy, bedtime, 14-day trends, 7-day table
- Body data ingest endpoint for an iOS Shortcut (v4 string format or JSON), plus manual paste
- Installable PWA with web push: pre-wake plan, wake notification, opt-in block nudges, shutdown reminder
- Import of a v4 JSON export (history carries over); JSON/CSV export; delete account
- Per-user daily LLM call cap and a global monthly budget guard
- Food (added Oct 15): barcode scan with product photos (Open Food Facts), saved foods and meals, kinds that swap in (93/7 for 80/20), photo or text estimates matched to saved foods first, one-tap Log Again with Undo, daily totals
- Food targets and reminders (added Oct 15): calorie and protein targets from body stats, goal, steps, and training days; Log Again ordered by what you eat at that time of day; nutrition label reading; past days and a 7-day chart; opt-in reminders after planned meal blocks

## Explicitly Not Doing (V1)
- Gmail access (restricted scope, needs Google security assessment)
- Writing to Google Calendar
- Native iOS/Android apps, direct Apple Health/HealthKit (planned for a public launch: a Capacitor iPhone shell with a HealthKit plugin; see DECISIONS.md)
- Outlook/iCloud calendars
- Payments, subscriptions, bring-your-own-key
- Teams, sharing plans, social features
- A free-form chat assistant
- Live maps, traffic, store inventory, or looking up store hours automatically (V2: a maps/places API; check its pricing first). V1 uses the user's saved places and travel times
- Location tracking or detecting where the user is (the user says where they are when replanning)
- Google verification for public launch (classmates phase stays under 100 users)

## Inputs And Outputs
- Inputs: Google Calendar events (all of a user's selected calendars), tasks (title, area, estimate, due, high), resume notes, settings, body data (`sleepmin=412;bed=00:14;wake=06:05;steps=8123;hrv=48;rhr=57;charge=62` plus alarm keys), block outcomes, reflections
- Output: a Plan object per user per date, same shape as v4: `headline`, `top3[]`, `blocks[] {start,end,title,area,kind,taskId,reason}`, `headsUp[]`, `learned[]`, `reading {reference,text,explanation} | null`
- Good output: every fixed event present at its exact time, no overlaps, travel blocks when location changes, about 15% buffer, task titles and ids that exist, no invented deadlines

## Open Questions
- Hosting picks (Vercel/Neon/Cloudflare are defaults in DESIGN.md); verify free-tier limits at setup. Blocks T9 deploy.
- Does the daily reading generalize (Bible, quote, nothing) or stay one user's? Blocks reading UI in T5; default is a per-user setting with "off" as default.
- Who pays for LLM calls after the classmates phase? Blocks nothing in V1; budget guard covers it.

## Milestones
1. **Core ported and testable** (T0-T1): Director logic runs from a script against fixtures. Riskiest-assumption test runs here.
2. **First user can log in and get a real plan** (T3-T5): auth, calendar, onboarding/import, Today view.
3. **Feature parity with v4** (T6-T8): tasks, resume notes, log, shutdown, body ingest.
4. **Proactive** (T9): PWA, push, scheduled pre-wake plans.
5. **Classmates live** (T10): deployed, invite codes handed out.
