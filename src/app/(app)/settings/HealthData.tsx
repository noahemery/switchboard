"use client";

import { useState, useTransition } from "react";
import type { HealthDataView } from "@/server/ingest";
import { ChevronIcon } from "@/ui/icons";
import { rotateIngestTokenAction, saveBodyPasteAction } from "./health-actions";

const EXAMPLE = "sleepmin=412;bed=00:14;wake=06:05;steps=8123;hrv=48;rhr=57;charge=62";
const ALARM_EXAMPLE = "alarm=06:00;up=06:04;mission=pushups;reps=20;snoozes=0";

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function HealthData({
  view,
  endpoint,
  canSave,
}: {
  view: HealthDataView | null;
  endpoint: string;
  canSave: boolean;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [hasToken, setHasToken] = useState(view?.hasToken ?? false);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [paste, setPaste] = useState("");
  const [charge, setCharge] = useState("");
  const [todayLine, setTodayLine] = useState(view?.todayLine ?? "");
  const [pending, startTransition] = useTransition();

  const rotate = () => {
    if (hasToken && !confirm) return setConfirm(true);
    setConfirm(false);
    startTransition(async () => {
      const r = await rotateIngestTokenAction();
      if (!r.ok) return setMsg({ text: r.errors[0] ?? "Could not create a token.", bad: true });
      setToken(r.value.token);
      setHasToken(true);
      setMsg(null);
    });
  };

  const save = () =>
    startTransition(async () => {
      const r = await saveBodyPasteAction(
        [paste, charge.trim() ? `charge=${charge.trim()}` : ""].filter(Boolean).join("\n"),
      );
      if (!r.ok) return setMsg({ text: r.errors[0] ?? "Could not save that.", bad: true });
      setTodayLine(r.value.line);
      setPaste("");
      setCharge("");
      setMsg({ text: `Saved ${r.value.stored.length} values for today.` });
    });

  const copyText = async (text: string, what: string) =>
    setMsg(
      (await copy(text))
        ? { text: `${what} copied.` }
        : { text: "Could not copy. Long-press the text and copy it instead.", bad: true },
    );

  return (
    <section className="card" aria-labelledby="health-h">
      <h2 id="health-h">Health Data</h2>
      <p className="note">
        An iPhone Shortcut can send your sleep, steps, and heart data here each morning. The
        Director uses it to plan your day.
      </p>
      <p style={{ margin: "10px 0 4px", fontSize: 15 }}>
        <span className="label">Today so far: </span>
        {todayLine || "no body data yet."}
      </p>
      {msg ? (
        <p className={msg.bad ? "error" : "note"} role={msg.bad ? "alert" : "status"}>
          {msg.text}
        </p>
      ) : null}

      <details className="more">
        <summary>
          Connect An iPhone Shortcut
          <ChevronIcon />
        </summary>
        <h3 className="label" style={{ marginTop: 0 }}>
          Your Token
        </h3>
        {token ? (
          <div className="stack" style={{ gap: 8 }}>
            <p className="note">Copy it now. It will not be shown again.</p>
            <code className="mono tokenbox">{token}</code>
            <button className="ghost" type="button" onClick={() => copyText(token, "Token")}>
              Copy Token
            </button>
          </div>
        ) : (
          <p className="note">
            {hasToken
              ? `You have a token${view?.tokenCreated ? ` (created ${view.tokenCreated})` : ""}. It is only shown once. Make a new one if you lost it; the old one stops working.`
              : "No token yet. Create one to connect a Shortcut."}
          </p>
        )}
        <button
          className="ghost"
          type="button"
          onClick={rotate}
          disabled={!canSave || pending}
          style={{ marginTop: 8 }}
        >
          {hasToken
            ? confirm
              ? "Tap Again To Replace Token"
              : "Make A New Token"
            : "Create Token"}
        </button>

        <h3 className="label">Endpoint</h3>
        <code className="mono tokenbox">{endpoint}</code>
        <button
          className="ghost"
          type="button"
          onClick={() => copyText(endpoint, "Endpoint")}
          style={{ marginTop: 8 }}
        >
          Copy Endpoint
        </button>

        <h3 className="label">Set Up The Shortcut</h3>
        <ol className="steps">
          <li>Open the Shortcuts app, tap +, and name the shortcut Send Body Data.</li>
          <li>
            Add a Text action with your values in this format (leave out any you do not have):
            <code className="mono tokenbox">{EXAMPLE}</code>
            Use Find Health Samples actions to fill in the numbers if you like.
          </li>
          <li>Add a Get Contents of URL action and paste the endpoint above as the URL.</li>
          <li>Tap the arrow to show more options and set Method to POST.</li>
          <li>
            Under Headers, add a header. Key: Authorization. Value: Bearer, a space, then your
            token.
          </li>
          <li>
            Set Request Body to JSON, add a Text field with the key text, and pick the Text from
            step 2 as its value.
          </li>
          <li>Run it once. You should see ok: true and the values that were stored.</li>
          <li>
            To run it every day, go to Automation, tap +, choose Alarm (When My Alarm Is Stopped) or
            Time of Day (a little after you usually wake), pick this shortcut, and choose Run
            Immediately.
          </li>
        </ol>
        <p className="note">
          An alarm app can add keys like <code className="mono">{ALARM_EXAMPLE}</code> to the same
          line. Sending again later only fills in or updates values; blank values never erase what
          is saved.
        </p>
      </details>

      <details className="more">
        <summary>
          Paste Body Data Instead
          <ChevronIcon />
        </summary>
        <label className="f" htmlFor="body-paste" style={{ marginTop: 0 }}>
          Body data for today
        </label>
        <textarea
          id="body-paste"
          className="field"
          rows={2}
          placeholder={EXAMPLE}
          value={paste}
          onChange={(e) => setPaste(e.currentTarget.value)}
        />
        <label className="f" htmlFor="body-charge">
          BioCharge (0 to 100, optional)
        </label>
        <input
          id="body-charge"
          className="field"
          type="number"
          inputMode="numeric"
          min={0}
          max={100}
          value={charge}
          onChange={(e) => setCharge(e.currentTarget.value)}
        />
        <button
          className="primary"
          type="button"
          onClick={save}
          disabled={!canSave || pending || (paste.trim() === "" && charge.trim() === "")}
          style={{ marginTop: 12 }}
        >
          Save Body Data
        </button>
      </details>
      {!canSave ? (
        <p className="note">Saving needs a database. Set DATABASE_URL and run the migrations.</p>
      ) : null}
    </section>
  );
}
