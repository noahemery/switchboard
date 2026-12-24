"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { subscribePushAction } from "@/app/(app)/settings/push-actions";
import { BellIcon } from "./icons";
import { detectPushSupport, enablePush } from "./push";

type Kind = "none" | "ask" | "install";

const DISMISSED = "sb-reminder-dismissed";
/** After Not Now, ask again in two weeks. */
const QUIET_DAYS = 14;

const noSubscribe = () => () => {};

function kindFor(vapidKey: string | null): Kind {
  if (!vapidKey) return "none";
  try {
    const at = Number(localStorage.getItem(DISMISSED) ?? 0);
    if (Date.now() - at < QUIET_DAYS * 86_400_000) return "none";
  } catch {
    // No storage: ask every time, Not Now still hides it for this visit.
  }
  const support = detectPushSupport();
  if (support === "needs_install") return "install";
  if (
    support === "ok" &&
    typeof Notification !== "undefined" &&
    Notification.permission === "default"
  )
    return "ask";
  return "none";
}

/**
 * One card on Today that explains reminders before the system prompt (research: warm up, then
 * ask from a tap), or, in iPhone Safari, how to install the app so reminders can work.
 */
export function ReminderPrompt({
  vapidKey,
  onDone,
}: {
  vapidKey: string | null;
  onDone: (msg: string, bad?: boolean) => void;
}) {
  const kind = useSyncExternalStore(
    noSubscribe,
    () => kindFor(vapidKey),
    () => "none" as Kind,
  );
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  if (kind === "none" || hidden) return null;

  const later = () => {
    try {
      localStorage.setItem(DISMISSED, String(Date.now()));
    } catch {
      // Hidden for this visit only.
    }
    setHidden(true);
  };
  const turnOn = () =>
    start(async () => {
      const r = await enablePush(vapidKey!, subscribePushAction);
      if (!r.ok) return onDone(r.error, true);
      setHidden(true);
      onDone("Reminders are on for this device");
    });

  return (
    <section className="card reminder" aria-labelledby="reminder-h">
      <div className="reminder-top">
        <span className="art" aria-hidden="true">
          <BellIcon />
        </span>
        <div>
          <h2 id="reminder-h">
            {kind === "install" ? "Add Switchboard To Your Home Screen" : "Get Reminders"}
          </h2>
          <p className="note">
            {kind === "install"
              ? "Reminders only work from the Home Screen app. In Safari, tap Share, then Add to Home Screen, then open Switchboard from there."
              : "A nudge when you wake and an hour before bed. Block-by-block nudges are optional in Settings. Nothing else."}
          </p>
        </div>
      </div>
      {kind === "install" ? (
        <button className="ghost" type="button" style={{ width: "100%" }} onClick={later}>
          Got It
        </button>
      ) : (
        <div className="row2">
          <button className="ghost" type="button" disabled={pending} onClick={later}>
            Not Now
          </button>
          <button className="primary" type="button" disabled={pending} onClick={turnOn}>
            Turn On
          </button>
        </div>
      )}
    </section>
  );
}
