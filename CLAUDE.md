# Switchboard V5

Read docs/SPEC.md (what and why), docs/DESIGN.md (architecture), and docs/TASKS.md (work log) before starting.

## Stack
Next.js App Router, TypeScript strict, Drizzle + Postgres, Auth.js (Google), Anthropic SDK, web-push, Vitest, Playwright for a few smoke tests. Node 20+. npm.

## Commands
- `npm run dev` / `npm run build` / `npm run lint` / `npm run typecheck`
- `npm test` (Vitest) and `npm run test:e2e` (Playwright, mock mode)
- `npm run db:generate` / `npm run db:migrate`
- `npm run plan:demo -- --fixture <name>` runs the Director from the CLI

## Environment
- This repo is built in cloud sessions that cannot reach Google or the user's accounts. Everything must work with `MOCK_MODE=1`: mock calendar, mock LLM (returns fixture plans), seeded demo user, no real secrets.
- If `ANTHROPIC_API_KEY` is set, `plan:demo` may call the real model; tests never do.
- Never commit secrets. Every new env var goes in `.env.example` with a comment.

## Architecture Rules
- `src/core` is pure: no imports from `next`, `react`, `src/server`, `src/adapters`, or any I/O. All Director logic lives there and is unit tested with fixtures in `tests/fixtures`.
- SQL only in `src/server/repos`. API routes stay thin: parse input with zod, call a server function, return.
- Never save a plan that has not passed `validatePlan`.
- No real personal data anywhere, including fixtures and docs. Rules and areas arrive through onboarding or the v4 import; test data uses a made-up student.

## Done Means
- `npm run lint && npm run typecheck && npm test && npm run build` all pass.
- New logic in `src/core` has tests, including the edge cases named in the task.
- docs/TASKS.md: tick the task's checkboxes and add a one-line note of anything deferred.
- Open a PR with a short summary, what was tested, and anything the user must do by hand (Google Cloud console, env vars, deploy steps).

## Style
- Small, focused PRs. Prefer editing existing files over new abstractions.
- User-facing copy: plain and direct, no em dashes, title case for headers.
- Mobile first: design at 380px width, then widen. Respect safe areas.
- When something is ambiguous, pick the simplest option consistent with SPEC.md, log it in docs/DECISIONS.md, and keep going rather than stopping.
- `.gitignore` must include `.env*` (except `.env.example`).

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
