# Deploy Switchboard

Takes about an hour the first time. Do the steps in order; each one says what you need from the step before. You do not need to download the code. You only need Node.js on your Windows PC to make a few secret values (step 2).

You will create accounts on: **Vercel** (hosts the app), **Neon** (the database), **Google Cloud** (sign-in and calendar), **Cloudflare** (the 5-minute timer), and **Anthropic** (the AI). All have free tiers except Anthropic, which bills per use; the app caps that spending (see Costs).

## 1. Get Your Own Copy

Vercel deploys the `main` branch of a GitHub repo you own. Fork this repo, or use the original if it is yours.

## 2. Make The Secrets

1. Install **Node.js LTS** from https://nodejs.org (the Windows installer, all defaults).
2. Open **PowerShell** and run each line below. Each prints one value; paste them into a private note with their names.

```powershell
# AUTH_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
# TOKEN_ENC_KEY (never change it later, or everyone must reconnect Google)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
# CRON_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (prints both)
npx web-push generate-vapid-keys
```

`VAPID_SUBJECT` is `mailto:` plus your email, for example `mailto:you@gmail.com`.

## 3. Create The Database (Neon)

1. Sign up at https://neon.tech and create a project named `switchboard`. Region: **AWS US East (N. Virginia)**, which is next to Vercel's default region.
2. On the project dashboard, click **Connect**, keep **Connection pooling** on, and copy the connection string (it starts with `postgresql://`). This is `DATABASE_URL`.

You do not create any tables. Every production deploy applies the database migrations before it builds (`scripts/vercel-build.mjs`).

## 4. Create The Vercel Project

1. Sign up at https://vercel.com with GitHub and click **Add New, Project**. Import your `switchboard` repo.
2. Leave the framework (Next.js) and build settings as they are.
3. Click **Deploy**. This first deploy has no settings yet; it only gives you the address.
4. Copy the address Vercel shows, for example `https://switchboard.vercel.app`. This is your **app URL**. (You can add a custom domain later in Settings, Domains; if you do, repeat step 5.3 with it.)

## 5. Set Up Google

Follow `docs/google-setup.md` from the top, with these answers:

1. App name **Switchboard**, your Gmail as the support and developer email.
2. On the branding page, set **Application home page** to your app URL plus `/signin`, **privacy policy** to the app URL plus `/privacy`, and **terms of service** to the app URL plus `/terms`.
3. In the OAuth client, use your app URL for the production origin and `<app URL>/api/auth/callback/google` for the production redirect URI.
4. Click **Publish app** so the status is **In production**. Do not leave it in Testing (Google signs everyone out every 7 days in Testing).

Copy the client ID (`AUTH_GOOGLE_ID`) and client secret (`AUTH_GOOGLE_SECRET`).

## 6. Get An Anthropic Key

1. At https://console.anthropic.com, add billing, then create an API key. This is `ANTHROPIC_API_KEY`.
2. Under Limits, set a monthly spend limit (for example $25) as a backstop to the app's own cap.

## 7. Add The Settings In Vercel

In the Vercel project: **Settings, Environment Variables**. Add each one below for the **Production** environment, then go to **Deployments**, open the latest one, and click **Redeploy**.

| Name | Value |
|---|---|
| `DATABASE_URL` | From step 3 |
| `AUTH_SECRET` | From step 2 |
| `TOKEN_ENC_KEY` | From step 2 |
| `AUTH_GOOGLE_ID` | From step 5 |
| `AUTH_GOOGLE_SECRET` | From step 5 |
| `ADMIN_EMAILS` | Your Gmail (admins skip invite codes and can make them) |
| `ANTHROPIC_API_KEY` | From step 6 |
| `VAPID_PUBLIC_KEY` | From step 2 |
| `VAPID_PRIVATE_KEY` | From step 2 |
| `VAPID_SUBJECT` | `mailto:` plus your email |
| `CRON_SECRET` | From step 2 |

Optional: `MONTHLY_LLM_BUDGET_USD` (default 20), `DAILY_PLAN_CAP` (plans per user per day, default 8), `DIRECTOR_MODEL` (default `claude-sonnet-5-5`), `CHEAP_MODEL` (used for brain dumps; default `claude-haiku-4-5-20251001`, `claude-haiku-5-5` also works).

Never add `MOCK_MODE`. The app refuses to start in production with it.

When the redeploy finishes, its build log should show the migrations running (lines from `drizzle-kit migrate`). If it shows an error about the database, check `DATABASE_URL`; if it mentions prepared statements or the pooler, copy Neon's string again with **Connection pooling** off and redeploy.

## 8. Start The Timer (Cloudflare)

The timer calls the app every 5 minutes so it can plan each morning and send reminders. Each job runs once per user per day, so a late or extra call is harmless.

1. Sign up at https://dash.cloudflare.com. Open **Workers & Pages**, click **Create**, pick the Hello World worker, name it `switchboard-cron`, and deploy it.
2. Click **Edit code**, replace everything with the code below, and click **Deploy**.

```js
export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      fetch(`${env.APP_URL.replace(/\/+$/, "")}/api/tick`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      }).then(async (res) => {
        const text = await res.text();
        if (!res.ok) throw new Error(`Tick failed with ${res.status}: ${text.slice(0, 200)}`);
        console.log(`Tick ok: ${text.slice(0, 200)}`);
      }),
    );
  },
};
```

3. In the worker's **Settings**, under variables: add `APP_URL` (your app URL, no slash at the end) as text, and `CRON_SECRET` (the same value as in Vercel) as a secret.
4. Still in **Settings**, under triggers, add a **Cron Trigger** with the schedule `*/5 * * * *`.
5. Open **Logs** (turn on live logs if asked). Within 5 minutes you should see `Tick ok`. A 401 means the two `CRON_SECRET` values differ.

The same worker is in `infra/cron-worker` with a `wrangler` deploy, if you ever prefer the command line.

## 9. First Sign-In

1. Open your app URL on your computer and click **Continue With Google**.
2. Google shows "Google hasn't verified this app". Click **Advanced**, then **Go to Switchboard (unsafe)**. This is expected until the app is verified, which is only needed past 100 users.
3. Allow calendar access. Setup starts; pick your calendars, wake and bed times, and areas.
4. On Today, tap **Plan My Day**. A real plan from your calendar should appear in a few seconds.

## 10. Install On Your iPhone

1. Open the app URL in **Safari**, tap **Share**, then **Add to Home Screen**, then **Add**.
2. Open Switchboard from the Home Screen and sign in again.
3. On Today, tap **Turn On** in the Get Reminders card and allow notifications. (Or Settings, Notifications.)
4. In Settings, Notifications, tap **Send A Test**. A notification should arrive within seconds.
5. For sleep and steps: Settings, Health Data, Connect An iPhone Shortcut.

## 11. Invite Classmates

1. Settings, Invite Codes (shown to admins). Create a code; set how many people can use it.
2. Send them the app URL, the code, and this note: "Google will warn that the app is unverified. Tap Advanced, then Go to Switchboard. On iPhone, add it to your Home Screen from Safari to get reminders."
3. The app allows 100 Google users while unverified.

## Costs

- **Anthropic:** the only real cost. Each plan costs about a cent or two with the default model. The app stops making plans for everyone once `MONTHLY_LLM_BUDGET_USD` is spent in a month and limits each user to `DAILY_PLAN_CAP` plans a day.
- **Vercel Hobby, Neon Free, Cloudflare Workers Free:** enough for a class-sized group. Vercel Hobby is for non-commercial use.

## Updating

Merge to `main`. Vercel builds it, applies any new database migrations, and goes live in a few minutes. Nothing else to do.

## When Something Is Wrong

| What you see | What to check |
|---|---|
| Sign-in fails with a redirect error | The redirect URI in Google matches `<app URL>/api/auth/callback/google` exactly. |
| "Google Calendar is disconnected" banner | Tap Reconnect. If it keeps coming back weekly, the Google app is still in Testing (step 5.4). |
| No morning plan or reminders | Cloudflare worker logs show `Tick ok`; Vercel has `CRON_SECRET`. |
| Turn On is missing on iPhone | The app was opened from Safari instead of the Home Screen icon, or iOS is older than 16.4. |
| Send A Test says "refused" | Turn reminders off and on in Settings on that device. |
| Plans say the budget is used up | Raise `MONTHLY_LLM_BUDGET_USD` in Vercel and redeploy, or wait for the next month. |
| Every page errors after a deploy | Vercel, Deployments, the deploy's build log. Roll back by opening the previous deploy and choosing **Instant Rollback**. |
