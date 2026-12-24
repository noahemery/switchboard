"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { subscribePushAction } from "@/app/(app)/settings/push-actions";
import { resyncPush } from "./push";

/** Back after this long in the background, the installed app reloads its data. */
const STALE_MS = 5 * 60_000;

/**
 * App-shell upkeep for the installed app, which can sit in memory for days: refresh server data
 * when it comes back after a while or on a new day, and keep this device's push subscription
 * current. Renders nothing.
 */
export function KeepFresh({ vapidKey }: { vapidKey: string | null }) {
  const router = useRouter();

  useEffect(() => {
    let hiddenAt = 0;
    let day = new Date().toDateString();
    const onVisible = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const today = new Date().toDateString();
      if (today !== day || (hiddenAt && Date.now() - hiddenAt > STALE_MS)) {
        day = today;
        router.refresh();
      }
      hiddenAt = 0;
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);

  useEffect(() => {
    void resyncPush(vapidKey, subscribePushAction);
  }, [vapidKey]);

  return null;
}
