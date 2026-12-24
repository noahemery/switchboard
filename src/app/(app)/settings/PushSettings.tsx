"use client";

import { useEffect, useState, useTransition } from "react";
import { detectPushSupport, enablePush, setPushWanted, type PushSupport } from "@/ui/push";
import {
  setMealNudgesAction,
  setNudgesAction,
  subscribePushAction,
  testPushAction,
  unsubscribePushAction,
} from "./push-actions";

type Support = "checking" | PushSupport;

export function PushSettings({
  vapidKey,
  nudges: initialNudges,
  mealNudges: initialMeal,
  canSave,
}: {
  vapidKey: string | null;
  nudges: boolean;
  mealNudges: boolean;
  canSave: boolean;
}) {
  const [support, setSupport] = useState<Support>("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [nudges, setNudges] = useState(initialNudges);
  const [meals, setMeals] = useState(initialMeal);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const s = detectPushSupport();
    let live = true;
    if (s === "ok") {
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => {
          // Subscribed before the app kept a flag: remember it so a dropped one is renewed.
          if (sub) setPushWanted(true);
          if (live) setEndpoint(sub?.endpoint ?? null);
        })
        .catch(() => undefined);
    }
    queueMicrotask(() => live && setSupport(s));
    return () => {
      live = false;
    };
  }, []);

  const enable = () =>
    startTransition(async () => {
      if (!vapidKey) return;
      const r = await enablePush(vapidKey, subscribePushAction);
      if (!r.ok) return setMsg({ text: r.error, bad: true });
      setEndpoint(r.endpoint);
      setMsg({ text: "Notifications are on for this device." });
    });

  const test = () =>
    startTransition(async () => {
      const r = await testPushAction();
      if (!r.ok) return setMsg({ text: r.errors[0] ?? "Could not send a test.", bad: true });
      const n = r.value.sent;
      setMsg({
        text: `Sent to ${n} device${n === 1 ? "" : "s"}. It should arrive in a few seconds.`,
      });
    });

  const disable = () =>
    startTransition(async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        const ep = sub?.endpoint ?? endpoint;
        if (ep) await unsubscribePushAction(ep);
        await sub?.unsubscribe();
        setPushWanted(false);
        setEndpoint(null);
        setMsg({ text: "Notifications are off for this device." });
      } catch {
        setMsg({ text: "Could not turn off notifications.", bad: true });
      }
    });

  const toggleMeals = (on: boolean) => {
    setMeals(on);
    startTransition(async () => {
      const r = await setMealNudgesAction(on);
      if (r.ok) return setMsg(null);
      setMeals(!on);
      setMsg({ text: r.errors[0] ?? "Could not save.", bad: true });
    });
  };

  const toggleNudges = (on: boolean) => {
    setNudges(on);
    startTransition(async () => {
      const r = await setNudgesAction(on);
      if (r.ok) return setMsg(null);
      setNudges(!on);
      setMsg({ text: r.errors[0] ?? "Could not save.", bad: true });
    });
  };

  return (
    <section className="card stack" aria-labelledby="notify-h" style={{ gap: 10 }}>
      <h2 id="notify-h" style={{ marginBottom: -6 }}>
        Notifications
      </h2>
      <p className="note">
        Switchboard plans your day 15 minutes before you wake, sends a notification at wake time,
        and reminds you to shut down an hour before your bedtime target.
      </p>

      {support === "needs_install" ? (
        <div className="callout">
          <p style={{ margin: "6px 0 2px", fontWeight: 650 }}>
            On iPhone, notifications only work from the installed app:
          </p>
          <ol className="steps">
            <li>Open this page in Safari.</li>
            <li>Tap the Share button.</li>
            <li>Tap Add to Home Screen, then Add.</li>
            <li>Open Switchboard from your Home Screen and come back to Settings.</li>
          </ol>
        </div>
      ) : null}
      {support === "unsupported" ? (
        <p className="note">This browser does not support notifications.</p>
      ) : null}
      {support === "ok" && !vapidKey ? (
        <p className="note">Notifications are not set up on this server yet.</p>
      ) : null}
      {support === "ok" && vapidKey ? (
        endpoint ? (
          <div className="row2">
            <button className="ghost" type="button" onClick={test} disabled={pending}>
              Send A Test
            </button>
            <button className="ghost" type="button" onClick={disable} disabled={pending}>
              Turn Off Here
            </button>
          </div>
        ) : (
          <button className="primary" type="button" onClick={enable} disabled={pending || !canSave}>
            Turn On Notifications
          </button>
        )
      ) : null}

      <label className="check">
        <input
          type="checkbox"
          checked={nudges}
          disabled={pending || !canSave}
          onChange={(e) => toggleNudges(e.target.checked)}
        />
        <span>Nudge me when each block starts</span>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={meals}
          disabled={pending || !canSave}
          onChange={(e) => toggleMeals(e.target.checked)}
        />
        <span>Remind me to log food after meal blocks, unless I already did</span>
      </label>
      {msg ? (
        <p className={msg.bad ? "error" : "note"} role={msg.bad ? "alert" : "status"}>
          {msg.text}
        </p>
      ) : null}
    </section>
  );
}
