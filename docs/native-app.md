# Native App Plan (Apple Health And App Store)

Not built yet. This is the plan for when Switchboard goes beyond classmates and needs one-tap
Apple Health linking instead of the iPhone Shortcut.

## Why A Native Shell

- A web app, installed or not, cannot read Apple Health. Only an App Store app with the
  HealthKit entitlement can, after the user approves each data type in the system sheet.
- The Shortcut bridge works but takes several confusing steps per person, and it only sends
  data when the Shortcut runs.
- Android has the same split: Health Connect is only open to installed apps.

## The Approach

Wrap the hosted web app in a thin Capacitor app and add one native piece: a health plugin.

1. **Shell:** Capacitor loads the deployed site (`server.url` set to the production domain), so
   every web change ships without an App Store update. Sign-in, push, camera, and the Food tab
   keep working as they do in Safari.
2. **Health plugin:** evaluate the maintained Capacitor health plugins (for example Capawesome
   Health, `@capgo/capacitor-health`, `@perfood/capacitor-healthkit`) for steps, active energy,
   sleep, resting heart rate, HRV, body weight, and workouts, on both HealthKit and Health
   Connect. Pick one that supports background delivery.
3. **Linking in one tap:** Settings shows Connect Apple Health only inside the native app. The
   tap asks the system for read access, then the app gets the user's ingest token from a new
   signed-in endpoint (no copy and paste) and stores it in the Keychain.
4. **Sending data:** after launch and on HealthKit background delivery, the app posts the day's
   numbers as JSON to the existing `/api/ingest/body` endpoint with that token. Nothing new is
   needed on the server for steps, sleep, and heart data; weight would add one field.
5. **What the app does with it:** food targets already use the 7-day step average. Next would be
   weight trends adjusting targets, and workouts marking training days on their own.

## What It Takes

- Apple Developer Program, 99 USD a year, and App Store review. HealthKit apps need clear
  purpose strings, the privacy policy link (already at `/privacy`), and must never use health
  data for ads or sell it.
- A Mac with Xcode to build, or a cloud Mac build (GitHub Actions macOS runners, Codemagic, or
  Ionic Appflow) if you work on Windows.
- TestFlight for classmates before a public listing.
- Google Play developer account (25 USD once) if Android follows.

## Not Chosen

- **Paid health data hubs** (Terra, Vital, and similar): fast, but a monthly per-user cost and
  another company holding health data.
- **Zepp's own API:** only covers Zepp devices; Apple Health already receives Zepp data when the
  user turns that on in the Zepp app, so reading Apple Health covers it.
