# Switchboard

A daily planner for students that decides what to do next. It reads your calendar, tasks, and the last two weeks of what you actually finished, asks Claude for a plan, and checks that plan with code before you ever see it.

![Three phone screens with demo data: Today with a "Now" card and the day's top three, the Tasks list, and the Food tab with calories left.](docs/images/screens.png)

## What It Does

- **Plans the day** around classes and work, with travel, meals, and some breathing room. When the day changes, one tap replans from now.
- **Takes a brain dump.** Type or dictate everything at once, and it becomes tasks, events, and study blocks that you confirm.
- **Orders errands** by travel time and opening hours, with a backup stop if one falls through.
- **Learns from your days.** Skips and edits turn into suggested rules that you accept or ignore.
- **Tracks food** from a barcode, a photo, or a sentence.
- **Installs on a phone** as a web app with reminders.

## How a Plan Gets Made

```mermaid
flowchart LR
    A[Calendar, tasks,<br>history, settings] --> B[Build the prompt]
    B --> C[Claude proposes<br>a day]
    C --> D{Check and repair<br>in code}
    D -->|passes| E[Save and show]
    D -->|fails| F[Retry once with<br>the list of errors]
    F --> D
    F -->|fails again| G[Keep the last<br>good plan]
```

**The model proposes and the code decides.** `validatePlan` puts a calendar event back if the model dropped or moved it, removes overlaps, and rejects a plan that visits a store after it closes. A plan that doesn't pass is never saved.

## Choices Worth a Look

- **The planning logic has no I/O.** Everything in [`src/core`](src/core) is plain TypeScript, so it runs in tests and from the command line without a database or an API key.
- **The whole app runs on fake services.** One setting swaps in a mock calendar, a mock model, and an in-memory Postgres. That is how the tests run for free.
- **AI spending has a ceiling.** There is a cap per user per day and a monthly budget for everyone. If the budget can't be read, planning stops instead of spending.
- **Google access is read-only,** and refresh tokens are encrypted before they are stored.

## Run It

Needs Node 20.19 or newer. No accounts or keys.

```bash
git clone https://github.com/noahemery/switchboard.git
cd switchboard
npm ci
cp .env.example .env.local
```

In `.env.local`, clear the value after `DATABASE_URL=` to use the in-memory database, then:

```bash
npm run dev
```

Open http://localhost:3000 and choose **Sign In As Demo User**.

To see one plan being made and repaired in the terminal, run `npm run plan:demo -- --fixture student-weekday`.

## Test It

```bash
npm run lint && npm run typecheck && npm test && npm run build
npx playwright install chromium && npm run test:e2e
```

There are 471 unit and integration tests and 13 browser tests. None of them call a real model or Google.

## Status

A personal project. Everything above works with demo data. The steps for running it with real accounts are in [DEPLOY.md](DEPLOY.md).

## Where Things Are

| Path | What's there |
|---|---|
| [`src/core`](src/core) | Prompts, checks, routing, scheduling, and nutrition math |
| [`src/server`](src/server) | Database access, spending limits, and the job that runs every 5 minutes |
| [`src/adapters`](src/adapters) | Google Calendar, Claude, Open Food Facts, and push, each with a mock |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Architecture, tables, and what happens when something fails |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Every judgment call, why, and how to undo it |

Built with Next.js, TypeScript, Postgres, Drizzle, and the Claude API, with Claude Code writing much of the code.

## License

[MIT](LICENSE)
