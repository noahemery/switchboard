"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { sendPush } from "@/adapters/push";
import { pushWire } from "@/core/schedule";
import { requestOrigin } from "@/server/origin";
import {
  deletePushSubscription,
  deletePushSubscriptionById,
  listPushSubscriptions,
  upsertPushSubscription,
} from "@/server/repos/push-subscriptions";
import { setMealNudges, setNudges } from "@/server/repos/settings";
import type { MutationResult } from "@/server/tasks";

const NO_DB = "This needs a database. Set DATABASE_URL.";

const subInput = z.object({
  endpoint: z.url().max(2048),
  keys: z.object({ p256dh: z.string().min(1).max(512), auth: z.string().min(1).max(512) }),
});

/** Saves this device's push subscription (PushSubscription.toJSON()). */
export async function subscribePushAction(input: unknown): Promise<MutationResult<null>> {
  const user = await requireUser();
  const parsed = subInput.safeParse(input);
  if (!parsed.success)
    return { ok: false, errors: ["This browser sent an unusable subscription."] };
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    const { endpoint, keys } = parsed.data;
    await upsertPushSubscription(getDb(), user.id, { endpoint, ...keys });
    return { ok: true, value: null };
  } catch {
    return { ok: false, errors: ["Could not turn on notifications. Try again."] };
  }
}

/** Removes this device's push subscription. */
export async function unsubscribePushAction(endpoint: unknown): Promise<MutationResult<null>> {
  const user = await requireUser();
  const parsed = z.string().min(1).max(2048).safeParse(endpoint);
  if (!parsed.success) return { ok: false, errors: ["Missing subscription."] };
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    await deletePushSubscription(getDb(), user.id, parsed.data);
    return { ok: true, value: null };
  } catch {
    return { ok: false, errors: ["Could not turn off notifications. Try again."] };
  }
}

/** Sends a test notification to every device with reminders on, to check the setup works. */
export async function testPushAction(): Promise<MutationResult<{ sent: number }>> {
  const user = await requireUser();
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    const db = getDb();
    const subs = await listPushSubscriptions(db, user.id);
    if (!subs.length) return { ok: false, errors: ["No device has reminders on yet."] };
    const wire = pushWire(
      {
        title: "Switchboard Test",
        body: "Reminders reach this device.",
        url: "/settings",
        tag: "test",
      },
      await requestOrigin(),
    );
    let sent = 0;
    for (const sub of subs) {
      const r = await sendPush(sub, wire);
      if (r.ok) sent++;
      else if (r.gone) await deletePushSubscriptionById(db, sub.id);
    }
    if (!sent)
      return { ok: false, errors: ["The push service refused it. Turn reminders off and on."] };
    return { ok: true, value: { sent } };
  } catch {
    return { ok: false, errors: ["Could not send a test. Try again."] };
  }
}

/** Turns block-start nudges on or off. */
export async function setNudgesAction(on: unknown): Promise<MutationResult<{ nudges: boolean }>> {
  const user = await requireUser();
  const parsed = z.boolean().safeParse(on);
  if (!parsed.success) return { ok: false, errors: ["Bad value."] };
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    await setNudges(getDb(), user.id, parsed.data);
    revalidatePath("/settings");
    return { ok: true, value: { nudges: parsed.data } };
  } catch {
    return { ok: false, errors: ["Could not save that. Try again."] };
  }
}

/** Turns meal reminders (after meal blocks, unless food was logged) on or off. */
export async function setMealNudgesAction(
  on: unknown,
): Promise<MutationResult<{ mealNudges: boolean }>> {
  const user = await requireUser();
  const parsed = z.boolean().safeParse(on);
  if (!parsed.success) return { ok: false, errors: ["Bad value."] };
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    await setMealNudges(getDb(), user.id, parsed.data);
    revalidatePath("/settings");
    return { ok: true, value: { mealNudges: parsed.data } };
  } catch {
    return { ok: false, errors: ["Could not save that. Try again."] };
  }
}
