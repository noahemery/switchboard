/**
 * Ingest tokens and body data ingest (iOS Shortcut and manual paste). The token is shown to the
 * user once; only its SHA-256 hash is stored. The same token authenticates /api/ingest/capture.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  bodyKeys,
  bodyKeysSeen,
  bodyLine,
  bodyTextFromInput,
  mergeBody,
  parseBody,
} from "@/core/body";
import { instantToLocal } from "@/core/time";
import type { BodyData, YMD } from "@/core/types";
import type { Db } from "@/server/db/client";
import { getDayBody, updateDayBody } from "@/server/repos/days";
import { findActiveTokenUser, getActiveToken, replaceToken } from "@/server/repos/ingest-tokens";
import { getSettings } from "@/server/repos/settings";

const TOKEN_PREFIX = "sb_";
const tokenSchema = z.string().regex(/^sb_[A-Za-z0-9_-]{43}$/);
/** Larger bodies are rejected before parsing. */
export const MAX_INGEST_BYTES = 10_000;

export function generateIngestToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export function hashIngestToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** The token from `Authorization: Bearer <token>` or `X-Switchboard-Token: <token>`. */
export function readIngestToken(headers: Headers): string | null {
  const auth = headers.get("authorization")?.trim() ?? "";
  const bearer = /^bearer\s+(\S+)$/i.exec(auth)?.[1];
  const alt = headers
    .get("x-switchboard-token")
    ?.trim()
    .replace(/^bearer\s+/i, "");
  const parsed = tokenSchema.safeParse(bearer ?? alt);
  return parsed.success ? parsed.data : null;
}

/** The user id for a request's ingest token, or null when it is missing, wrong, or revoked. */
export async function authenticateIngestToken(db: Db, headers: Headers): Promise<string | null> {
  const token = readIngestToken(headers);
  if (!token) return null;
  return findActiveTokenUser(db, hashIngestToken(token));
}

/** Creates a new token and revokes the old one. Returns the plaintext, which is never stored. */
export async function rotateIngestToken(db: Db, userId: string, now = new Date()) {
  const token = generateIngestToken();
  await replaceToken(db, userId, hashIngestToken(token), now);
  return token;
}

export type BodyIngestResult =
  | { ok: true; date: YMD; stored: string[]; body: BodyData }
  | { ok: false; date: YMD; parsed: string[]; seen: string[] };

/**
 * Parses a v4 string or JSON body and merges it into today's day record (today in the user's
 * timezone at `now`). Nothing is written when no usable value was found.
 */
export async function ingestBodyText(
  db: Db,
  userId: string,
  raw: string,
  now: Date,
): Promise<BodyIngestResult> {
  const tz = (await getSettings(db, userId))?.tz ?? "UTC";
  const date = instantToLocal(now, tz).date;
  const text = bodyTextFromInput(raw);
  const incoming = parseBody(text);
  if (bodyKeys(incoming).length === 0) {
    const parsed = [
      ...Object.keys(incoming).filter((k) => k !== "alarm"),
      ...Object.keys(incoming.alarm ?? {}).map((k) => `alarm.${k}`),
    ];
    return { ok: false, date, parsed, seen: bodyKeysSeen(text) };
  }
  return updateDayBody(db, userId, date, (current) => {
    const { body, stored } = mergeBody(current as BodyData | null, incoming);
    return { body, result: { ok: true as const, date, stored, body } };
  });
}

const json = (status: number, payload: object) => Response.json(payload, { status });

export interface BodyIngestDeps {
  getDb: () => Db;
  now: () => Date;
}

/** POST /api/ingest/body. */
export async function handleBodyIngest(req: Request, deps: BodyIngestDeps): Promise<Response> {
  let db: Db;
  try {
    db = deps.getDb();
  } catch {
    return json(503, { ok: false, error: "no_database", message: "Ingest needs a database." });
  }
  const userId = await authenticateIngestToken(db, req.headers);
  if (!userId)
    return json(401, {
      ok: false,
      error: "unauthorized",
      message: "Missing or invalid token. Create a new one in Settings, Health Data.",
    });
  const raw = await req.text().catch(() => "");
  if (raw.length > MAX_INGEST_BYTES)
    return json(413, { ok: false, error: "too_large", message: "Send less than 10 KB." });
  const r = await ingestBodyText(db, userId, raw, deps.now());
  if (!r.ok)
    return json(400, {
      ok: false,
      error: "nothing_usable",
      message: "No body data was recognized. Send keys like sleepmin=412;wake=06:05;steps=8123.",
      date: r.date,
      parsed: r.parsed,
      seen: r.seen,
    });
  return json(200, { ok: true, date: r.date, stored: r.stored });
}

export interface HealthDataView {
  hasToken: boolean;
  tokenCreated: string | null;
  today: YMD;
  todayLine: string;
}

/** What the Settings page shows for the Health Data section. */
export async function loadHealthData(db: Db, userId: string, now: Date): Promise<HealthDataView> {
  const [token, s] = await Promise.all([getActiveToken(db, userId), getSettings(db, userId)]);
  const tz = s?.tz ?? "UTC";
  const today = instantToLocal(now, tz).date;
  const body = (await getDayBody(db, userId, today)) as BodyData | null;
  const created = token ? instantToLocal(token.createdAt, tz) : null;
  return {
    hasToken: token !== null,
    tokenCreated: created ? `${created.date} ${created.time}` : null,
    today,
    todayLine: bodyLine(body),
  };
}
