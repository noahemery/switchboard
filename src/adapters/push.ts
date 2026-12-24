import webpush from "web-push";
import { getEnv } from "@/server/env";

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type PushResult = { ok: true } | { ok: false; gone: boolean; error: string };

/** Sends a web push. In mock mode it only logs. Subscribe flow arrives in T9. */
export async function sendPush(sub: PushSubscriptionKeys, payload: unknown): Promise<PushResult> {
  const env = getEnv();
  if (env.MOCK_MODE) {
    console.info("[mock push]", sub.endpoint, JSON.stringify(payload));
    return { ok: true };
  }
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
    return { ok: false, gone: false, error: "VAPID keys are not configured." };
  }
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
    );
    return { ok: true };
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    return { ok: false, gone: status === 404 || status === 410, error: String(err) };
  }
}
