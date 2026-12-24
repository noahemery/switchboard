import Link from "next/link";
import { signOutAction } from "@/app/signin/actions";
import { requireUser } from "@/server/auth";
import { loadCalendarChoices } from "@/server/calendars";
import { getDb, hasDatabase } from "@/server/db/client";
import { serverNow } from "@/server/clock";
import { getEnv } from "@/server/env";
import { loadHealthData } from "@/server/ingest";
import { requestOrigin } from "@/server/origin";
import { getSettings } from "@/server/repos/settings";
import { saveCalendarsAction } from "./actions";
import { DeleteAccount } from "./DeleteAccount";
import { HealthData } from "./HealthData";
import { PushSettings } from "./PushSettings";
import { ImportV4 } from "@/ui/ImportV4";
import { ChevronIcon } from "@/ui/icons";
import { PageHeader } from "@/ui/PageHeader";

export const dynamic = "force-dynamic";

export const metadata = { title: "Settings | Switchboard" };

/** The ingest URL as the user reaches this app. */
async function ingestEndpoint(): Promise<string> {
  return `${await requestOrigin()}/api/ingest/body`;
}

async function loadHealth(userId: string) {
  if (!hasDatabase()) return null;
  try {
    return await loadHealthData(getDb(), userId, serverNow());
  } catch {
    return null;
  }
}

async function loadNudges(
  userId: string,
): Promise<{ nudges: boolean; mealNudges: boolean } | null> {
  if (!hasDatabase()) return null;
  try {
    const s = await getSettings(getDb(), userId);
    return { nudges: s?.nudges ?? false, mealNudges: s?.mealNudges ?? false };
  } catch {
    return null;
  }
}

const saveErrors: Record<string, string> = {
  no_db: "Saving needs a database. Set DATABASE_URL and run the migrations.",
  load_failed: "Could not reach your calendars, so nothing was saved. Try again.",
  none_selected: "Pick at least one calendar.",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const user = await requireUser();
  const choices = await loadCalendarChoices(user.id);
  const selected = new Set(choices.selected);
  const [health, endpoint, nudges] = await Promise.all([
    loadHealth(user.id),
    ingestEndpoint(),
    loadNudges(user.id),
  ]);

  return (
    <main className="wrap">
      <PageHeader title="Settings" settings={false} />

      <PushSettings
        vapidKey={getEnv().VAPID_PUBLIC_KEY ?? null}
        nudges={nudges?.nudges ?? false}
        mealNudges={nudges?.mealNudges ?? false}
        canSave={nudges !== null}
      />

      <section className="card" aria-labelledby="calendars-h">
        <h2 id="calendars-h">Calendars</h2>
        <p className="note">Pick the calendars the Director plans around.</p>
        {params.saved === "calendars" ? (
          <p className="note" role="status">
            Saved.
          </p>
        ) : null}
        {params.error && saveErrors[params.error] ? (
          <p className="error" role="alert">
            {saveErrors[params.error]}
          </p>
        ) : null}
        {choices.needsReauth ? (
          <p className="error">
            Google Calendar is disconnected. <Link href="/signin?reconnect=1">Reconnect</Link>
          </p>
        ) : null}
        {choices.error ? <p className="error">{choices.error}</p> : null}
        {choices.calendars.length > 0 ? (
          <form action={saveCalendarsAction}>
            {choices.calendars.map((c) => (
              <label key={c.id} className="check">
                <input
                  type="checkbox"
                  name="calendar"
                  value={c.id}
                  defaultChecked={selected.has(c.id)}
                />
                <span className="swatch" style={{ background: c.color ?? "var(--other)" }} />
                <span>
                  {c.name}
                  {c.primary ? <span className="note"> (primary)</span> : null}
                </span>
              </label>
            ))}
            <button
              className="primary"
              type="submit"
              disabled={!choices.canSave}
              style={{ marginTop: 10 }}
            >
              Save Calendars
            </button>
            {!choices.canSave ? <p className="note">{saveErrors.no_db}</p> : null}
          </form>
        ) : null}
      </section>

      <section className="card" aria-labelledby="setup-h">
        <h2 id="setup-h">Your Day</h2>
        <p className="note">What the Director plans around.</p>
        <Link className="navrow" href="/onboarding">
          <span>
            Edit Setup
            <small>Wake and bed times, areas, home, Drive level</small>
          </span>
          <ChevronIcon />
        </Link>
        <Link className="navrow" href="/settings/places">
          <span>
            Places And Travel Times
            <small>Opening hours and tags for errands</small>
          </span>
          <ChevronIcon />
        </Link>
        <Link className="navrow" href="/settings/food">
          <span>
            Food Goals
            <small>Daily calories and protein, training days</small>
          </span>
          <ChevronIcon />
        </Link>
      </section>

      <HealthData view={health} endpoint={endpoint} canSave={health !== null} />

      <section className="card" aria-labelledby="siri-h">
        <h2 id="siri-h">Siri Brain Dump</h2>
        <p className="note">
          Say &ldquo;Hey Siri, Switchboard&rdquo; and talk. What you say waits on Today until you
          confirm it. It uses the same token as Health Data.
        </p>
        <details className="more">
          <summary>
            Set Up The Shortcut
            <ChevronIcon />
          </summary>
          <ol className="steps">
            <li>In Shortcuts, make a new shortcut named Switchboard.</li>
            <li>Add Dictate Text.</li>
            <li>
              Add Get Contents of URL with this URL:{" "}
              <code className="mono tokenbox">
                {endpoint.replace(/\/api\/ingest\/body$/, "/api/ingest/capture")}
              </code>
            </li>
            <li>
              Set Method to POST. Add a header named Authorization with the value Bearer and your
              token. Set Request Body to JSON with one key, text, set to Dictated Text.
            </li>
            <li>
              Add Get Dictionary Value for the key message, then Speak Text, so Siri reads back what
              it saved.
            </li>
          </ol>
        </details>
      </section>

      <section className="card" aria-labelledby="data-h">
        <h2 id="data-h">Your Data</h2>
        <p className="note">
          Download everything Switchboard stores for you. The JSON file can be imported back.
        </p>
        <div className="stack" style={{ marginTop: 10, gap: 8 }}>
          <a className="ghost btn" href="/api/export?format=json" download>
            Download All (JSON)
          </a>
          <a className="ghost btn" href="/api/export?format=csv" download>
            Download Days (CSV)
          </a>
        </div>
        <details className="more" style={{ marginTop: 14 }}>
          <summary>
            Import From v4
            <ChevronIcon />
          </summary>
          <p className="note" style={{ marginTop: 0 }}>
            Adds a v4 export to what is here. It only replaces your times, time zone, reading, and
            Drive level, when the file has them.
          </p>
          <ImportV4 />
        </details>
      </section>

      <section className="card stack" aria-labelledby="account-h">
        <div>
          <h2 id="account-h">Account</h2>
          <p className="note" style={{ marginBottom: 0 }}>
            Signed in as {user.email ?? user.name ?? "you"}.
          </p>
        </div>
        {user.isAdmin ? (
          <Link className="navrow" href="/admin/invites" style={{ marginBottom: -12 }}>
            Invite Codes
            <ChevronIcon />
          </Link>
        ) : null}
        <form action={signOutAction}>
          <button className="ghost" type="submit" style={{ width: "100%" }}>
            Sign Out
          </button>
        </form>
        <DeleteAccount />
        <p className="note" style={{ margin: 0, textAlign: "center" }}>
          <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
        </p>
      </section>
    </main>
  );
}
