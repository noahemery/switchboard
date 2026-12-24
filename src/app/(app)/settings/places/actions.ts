"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { removePlace, savePlace, saveTravel } from "@/server/places";

const NO_DB = { ok: false, error: "Places need a database. Set DATABASE_URL." } as const;
const BAD = { ok: false, error: "That request was not valid." } as const;

const place = z.object({
  id: z.string().uuid().nullable().optional(),
  name: z.string().max(120),
  kind: z.string().max(20),
  address: z.string().max(400).nullable().optional(),
  tags: z.string().max(400).nullable().optional(),
  days: z.array(z.string().max(3)).max(7).optional(),
  open: z.string().max(5).nullable().optional(),
  close: z.string().max(5).nullable().optional(),
});
const travel = z.object({
  a: z.string().uuid(),
  b: z.string().uuid(),
  minutes: z.union([z.number(), z.string().max(10)]).nullable(),
});

async function guard() {
  const user = await requireUser();
  return hasDatabase() ? user.id : null;
}

export async function savePlaceAction(input: unknown) {
  const p = place.safeParse(input);
  if (!p.success) return BAD;
  const userId = await guard();
  if (!userId) return NO_DB;
  const r = await savePlace(getDb(), userId, p.data);
  revalidatePath("/settings/places");
  return r;
}

export async function deletePlaceAction(id: unknown) {
  const p = z.string().uuid().safeParse(id);
  if (!p.success) return BAD;
  const userId = await guard();
  if (!userId) return NO_DB;
  const ok = await removePlace(getDb(), userId, p.data);
  revalidatePath("/settings/places");
  return ok ? ({ ok: true } as const) : ({ ok: false, error: "That place is gone." } as const);
}

export async function saveTravelAction(input: unknown) {
  const p = travel.safeParse(input);
  if (!p.success) return BAD;
  const userId = await guard();
  if (!userId) return NO_DB;
  const r = await saveTravel(getDb(), userId, p.data.a, p.data.b, p.data.minutes);
  revalidatePath("/settings/places");
  return r;
}
