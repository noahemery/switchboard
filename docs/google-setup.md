# Google Sign-In And Calendar Setup

One-time steps in Google Cloud console so real (non-mock) sign-in works. Takes about 15 minutes.

## 1. Project And API
1. Go to https://console.cloud.google.com and create a project (for example "Switchboard").
2. APIs & Services > Library: enable **Google Calendar API**.

## 2. OAuth Consent Screen (Google Auth Platform)
1. APIs & Services > OAuth consent screen (now called "Google Auth Platform"). User type: **External**.
2. App name "Switchboard", your support email, developer contact email. On the Branding page, set the home page to `https://<your-production-domain>/signin`, the privacy policy to `/privacy`, and the terms of service to `/terms` on the same domain. Both pages are built into the app.
3. Scopes (Data Access): add `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, and `https://www.googleapis.com/auth/calendar.readonly`. Calendar read-only is a "sensitive" scope.
4. Audience: set publishing status to **In production** (click **Publish app**) even though the app is unverified. Do not leave it in **Testing**: in Testing, Google expires refresh tokens after 7 days, so every user would have to reconnect once a week.
   - While unverified, Google shows an "unverified app" warning on sign-in. Users click **Advanced**, then **Go to Switchboard (unsafe)** to continue. Tell classmates to expect it.
   - An unverified app in production is capped at 100 users, which is enough for the classmates phase. No Google verification is needed until you want more.
   - You do not need to add test users once the app is In production.

## 3. OAuth Client
1. APIs & Services > Credentials > Create credentials > **OAuth client ID**, type **Web application**.
2. Authorized JavaScript origins:
   - `http://localhost:3000`
   - `https://<your-production-domain>` (for example `https://switchboard.vercel.app`)
3. Authorized redirect URIs:
   - `http://localhost:3000/api/auth/callback/google`
   - `https://<your-production-domain>/api/auth/callback/google`
4. Save. Copy the client ID and client secret.

## 4. Environment Variables
Set these in `.env.local` (local) and in Vercel project settings (production). Leave `MOCK_MODE` unset.

| Var | Value |
|---|---|
| `AUTH_GOOGLE_ID` | OAuth client ID |
| `AUTH_GOOGLE_SECRET` | OAuth client secret |
| `AUTH_SECRET` | `npx auth secret` or `openssl rand -base64 32` |
| `TOKEN_ENC_KEY` | 32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `ADMIN_EMAILS` | Your Google email (comma separated for more than one) |
| `DATABASE_URL` | Postgres URL (Neon), migrated with `npm run db:migrate` |

Changing `TOKEN_ENC_KEY` later makes stored refresh tokens unreadable; every user then has to reconnect once.

## 5. Check It
1. `npm run dev`, open `http://localhost:3000`, Continue With Google. Admin emails skip the invite code.
2. Settings > Calendars should list your calendars. Pick the ones to plan around and save.
3. Settings > Invite Codes (admins only) creates codes for classmates. New users enter the code on the sign-in page before continuing with Google.
