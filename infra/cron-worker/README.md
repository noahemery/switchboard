# Switchboard Cron Worker

Calls `POST /api/tick` on the deployed app every 5 minutes. The tick plans each user's day 15 minutes before wake, sends the wake notification, block-start nudges (if turned on), and the shutdown reminder. Each job runs once per user per day, so extra or late calls are safe.

## Deploy

1. Pick a long random secret, for example `openssl rand -base64 32`.
2. Set it as `CRON_SECRET` in the app's environment (Vercel project settings) and redeploy the app.
3. In this folder, set `APP_URL` in `wrangler.toml` to the app's URL (no trailing slash).
4. Log in and deploy:
   ```sh
   cd infra/cron-worker
   npx wrangler login
   npx wrangler secret put CRON_SECRET   # paste the same secret
   npx wrangler deploy
   ```
5. Check it: in the Cloudflare dashboard, open the worker, then Logs. Each run prints `Tick ok: {"ok":true,"planned":0,"pushed":0,"skipped":0}`. A 401 means the secrets do not match.

## Test By Hand

```sh
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-app.vercel.app/api/tick
```
