/** The Places settings page: saved places (name, type, address, tags, hours) and travel times. */
import { buildHours, hoursSummary, parseTags } from "@/core/errands";
import { cleanMinutes, PLACE_KINDS } from "@/core/onboarding";
import { WEEKDAYS, type WeekHours } from "@/core/types";
import type { Db } from "@/server/db/client";
import {
  clearTravelTime,
  deletePlace,
  getPlace,
  insertPlace,
  listPlaces,
  listTravelTimes,
  setTravelTime,
  updatePlace,
} from "@/server/repos/places";

export interface PlaceView {
  id: string;
  name: string;
  kind: string;
  address: string;
  tags: string[];
  /** Days with hours and the first open/close (the simple editor's values). */
  days: string[];
  open: string;
  close: string;
  hoursText: string;
}

export interface PlacesPage {
  places: PlaceView[];
  /** Every pair of places once, with the saved minutes or null. */
  travel: Array<{ a: string; b: string; minutes: number | null }>;
}

function toView(p: Awaited<ReturnType<typeof listPlaces>>[number]): PlaceView {
  const hours = (p.hours ?? null) as WeekHours | null;
  const days = WEEKDAYS.filter((d) => hours?.[d]?.length);
  const first = days.length ? hours![days[0]!]![0]! : null;
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    address: p.address ?? "",
    tags: p.tags,
    days,
    open: first?.[0] ?? "",
    close: first?.[1] ?? "",
    hoursText: hoursSummary(hours),
  };
}

export async function loadPlacesPage(db: Db, userId: string): Promise<PlacesPage> {
  const [rows, travel] = await Promise.all([listPlaces(db, userId), listTravelTimes(db, userId)]);
  const pairs: PlacesPage["travel"] = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]!.id;
      const b = rows[j]!.id;
      const t = travel.find(
        (x) => (x.fromPlace === a && x.toPlace === b) || (x.fromPlace === b && x.toPlace === a),
      );
      pairs.push({ a, b, minutes: t?.minutes ?? null });
    }
  return { places: rows.map(toView), travel: pairs.slice(0, 120) };
}

export interface PlaceInput {
  id?: string | null;
  name: string;
  kind: string;
  address?: string | null;
  tags?: string | string[] | null;
  days?: string[];
  open?: string | null;
  close?: string | null;
}

export type PlaceResult = { ok: true; id: string } | { ok: false; error: string };

/** Adds or edits a place. Only one home; names must be unique per user. */
export async function savePlace(db: Db, userId: string, input: PlaceInput): Promise<PlaceResult> {
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) return { ok: false, error: "Give the place a name." };
  const kind = (PLACE_KINDS as readonly string[]).includes(input.kind) ? input.kind : "other";
  const hours = buildHours(input.days ?? [], input.open, input.close);
  if (!hours.ok) return hours;
  const rows = await listPlaces(db, userId);
  if (rows.some((p) => p.id !== input.id && p.name.toLowerCase() === name.toLowerCase()))
    return { ok: false, error: "You already have a place with that name." };
  if (kind === "home" && rows.some((p) => p.id !== input.id && p.kind === "home"))
    return { ok: false, error: "You already have a home. Edit that one instead." };
  const values = {
    name,
    kind,
    address: input.address?.trim().slice(0, 200) || null,
    tags: parseTags(input.tags),
    hours: hours.hours as Record<string, Array<[string, string]>> | null,
  };
  if (input.id) {
    const r = await updatePlace(db, userId, input.id, values);
    return r ? { ok: true, id: r.id } : { ok: false, error: "That place is gone." };
  }
  const r = await insertPlace(db, { userId, ...values });
  return { ok: true, id: r.id };
}

export async function removePlace(db: Db, userId: string, id: string): Promise<boolean> {
  return deletePlace(db, userId, id);
}

/** Sets (or with null, clears) the travel time between two of the user's places. */
export async function saveTravel(
  db: Db,
  userId: string,
  a: string,
  b: string,
  minutes: number | string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (a === b) return { ok: false, error: "Pick two different places." };
  const [pa, pb] = await Promise.all([getPlace(db, userId, a), getPlace(db, userId, b)]);
  if (!pa || !pb) return { ok: false, error: "That place is gone." };
  if (minutes === null || minutes === "") {
    await clearTravelTime(db, userId, a, b);
    return { ok: true };
  }
  const m = cleanMinutes(minutes);
  if (m === null) return { ok: false, error: "Minutes must be from 1 to 240." };
  await setTravelTime(db, userId, a, b, m);
  return { ok: true };
}
