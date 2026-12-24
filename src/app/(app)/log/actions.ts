"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { TIME_RE } from "@/core/time";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { logUnplanned, removeUnplanned, type LogResult } from "@/server/log";

const NO_DB = { ok: false, error: "The log needs a database. Set DATABASE_URL." } as const;
const BAD = { ok: false, error: "That request was not valid." } as const;

const entry = z.object({
  title: z.string().max(1000),
  area: z.string().max(100).nullable().optional(),
  start: z.string().regex(TIME_RE).nullable().optional(),
  end: z.string().regex(TIME_RE).nullable().optional(),
});

async function run(fn: (userId: string) => Promise<LogResult>): Promise<LogResult> {
  const user = await requireUser();
  if (!hasDatabase()) return NO_DB;
  try {
    const r = await fn(user.id);
    revalidatePath("/log");
    return r;
  } catch (err) {
    console.error("Log action failed", err);
    return { ok: false, error: "Could not save that. Try again." };
  }
}

export async function logEntryAction(raw: unknown) {
  const p = entry.safeParse(raw);
  if (!p.success) return BAD;
  return run((userId) => logUnplanned(getDb(), userId, p.data, serverNow()));
}

export async function removeEntryAction(index: unknown) {
  const p = z.number().int().min(0).max(100).safeParse(index);
  if (!p.success) return BAD;
  return run((userId) => removeUnplanned(getDb(), userId, p.data, serverNow()));
}
