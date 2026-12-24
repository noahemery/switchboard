/** Browser-side push helpers shared by Settings and the app shell. */

/** Set while this device should stay subscribed, so a vanished subscription can be renewed. */
export const PUSH_FLAG = "sb-push-on";
const SYNCED = "sb-push-synced";

/** VAPID public key (base64url) to the bytes PushManager.subscribe wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode or storage cleared: fine, the next launch tries again.
  }
}

export const setPushWanted = (on: boolean) => write(PUSH_FLAG, on ? "1" : null);

export type PushSupport = "ok" | "needs_install" | "unsupported";

/** iPhone Safari only allows push from the Home Screen app. */
export function detectPushSupport(): PushSupport {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "needs_install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported";
  return "ok";
}

type Save = (sub: PushSubscriptionJSON) => Promise<{ ok: boolean; errors?: readonly string[] }>;

/**
 * Asks for permission and subscribes this device. Call it straight from a tap: Safari only
 * shows the permission prompt for a user gesture.
 */
export async function enablePush(
  vapidKey: string,
  save: Save,
): Promise<{ ok: true; endpoint: string } | { ok: false; error: string }> {
  try {
    if ((await Notification.requestPermission()) !== "granted")
      return {
        ok: false,
        error: "Notifications are blocked. Allow them in your browser settings.",
      };
    const reg = await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(vapidKey),
      }));
    const r = await save(sub.toJSON());
    if (!r.ok) return { ok: false, error: r.errors?.[0] ?? "Could not turn on." };
    setPushWanted(true);
    return { ok: true, endpoint: sub.endpoint };
  } catch {
    return { ok: false, error: "Could not turn on notifications on this device." };
  }
}

/**
 * Once a day per device, re-sends this device's push subscription to the server, and renews it
 * if Safari dropped it while the user still wants notifications. Never asks for permission.
 */
export async function resyncPush(vapidKey: string | null, save: Save): Promise<void> {
  if (!vapidKey || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const today = new Date().toDateString();
  if (read(SYNCED) === today) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub && read(PUSH_FLAG) === "1")
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(vapidKey),
      });
    if (sub && (await save(sub.toJSON())).ok) write(SYNCED, today);
  } catch {
    // Push is best effort; Settings shows the real state.
  }
}
