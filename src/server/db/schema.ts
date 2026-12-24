/**
 * Full Drizzle schema for Switchboard V5. Every table from DESIGN.md is defined here in T0
 * so later tasks add behavior without colliding on migrations.
 *
 * users / accounts / sessions / verification_tokens follow the @auth/drizzle-adapter
 * Postgres shapes (property names must match the adapter).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const driveEnum = pgEnum("drive", ["steady", "ambitious", "all_out"]);
export const taskKindEnum = pgEnum("task_kind", ["errand", "work", "personal"]);
export const suggestionStatusEnum = pgEnum("suggestion_status", [
  "pending",
  "accepted",
  "dismissed",
]);
export const captureStatusEnum = pgEnum("capture_status", ["pending", "confirmed", "dismissed"]);

const createdAt = () =>
  timestamp("created_at", { mode: "date", withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { mode: "date", withTimezone: true }).notNull().defaultNow();
const userRef = () =>
  text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

// ---------- Auth.js ----------

export const users = pgTable("users", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date", withTimezone: true }),
  image: text("image"),
  createdAt: createdAt(),
});

export const accounts = pgTable(
  "accounts",
  {
    userId: userRef(),
    type: text("type").$type<"oauth" | "oidc" | "email" | "webauthn">().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    /** Stored encrypted (AES-256-GCM, TOKEN_ENC_KEY). */
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
    needsReauth: boolean("needs_reauth").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index("accounts_user_idx").on(t.userId),
  ],
);

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: userRef(),
  expires: timestamp("expires", { mode: "date", withTimezone: true }).notNull(),
});

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date", withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
);

// ---------- App ----------

export const invites = pgTable("invites", {
  code: text("code").primaryKey(),
  usesLeft: integer("uses_left").notNull().default(1),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const settings = pgTable("settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tz: text("tz").notNull().default("UTC"),
  /** "HH:mm" in the user's tz. */
  wake: text("wake").notNull().default("07:00"),
  bedTarget: text("bed_target").notNull().default("23:00"),
  dayEnd: text("day_end").notNull().default("22:30"),
  drive: driveEnum("drive").notNull().default("steady"),
  /** [{ key, label, color }] */
  areas: jsonb("areas")
    .$type<Array<{ key: string; label: string; color?: string }>>()
    .notNull()
    .default([]),
  rules: text("rules")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  priorities: text("priorities")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** { kind: "off" | "bible" | "quote", ... } */
  reading: jsonb("reading")
    .$type<{ kind: string; [k: string]: unknown }>()
    .notNull()
    .default({ kind: "off" }),
  nudges: boolean("nudges").notNull().default(false),
  /** Food goals for daily targets (T13): body stats, goal, training days. Null until set. */
  nutrition: jsonb("nutrition"),
  /** Push a reminder to log a meal after each planned meal block, unless food was logged. */
  mealNudges: boolean("meal_nudges").notNull().default(false),
  /** Google calendar ids the user includes in planning (T3). */
  calendarIds: text("calendar_ids")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  onboardedAt: timestamp("onboarded_at", { mode: "date", withTimezone: true }),
  /** Gap questions already asked at shutdown (answered or skipped), by id. */
  gapAsked: text("gap_asked")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  updatedAt: updatedAt(),
});

export const places = pgTable(
  "places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("other"),
    address: text("address"),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** { mon: [["09:00","17:00"]], ... } */
    hours: jsonb("hours").$type<Record<string, Array<[string, string]>>>(),
    createdAt: createdAt(),
  },
  (t) => [index("places_user_idx").on(t.userId)],
);

export const travelTimes = pgTable(
  "travel_times",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    fromPlace: uuid("from_place")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    toPlace: uuid("to_place")
      .notNull()
      .references(() => places.id, { onDelete: "cascade" }),
    minutes: integer("minutes").notNull(),
    mode: text("mode").notNull().default("drive"),
  },
  (t) => [uniqueIndex("travel_times_route_uq").on(t.userId, t.fromPlace, t.toPlace, t.mode)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    title: text("title").notNull(),
    area: text("area"),
    estimateMin: integer("estimate_min"),
    due: date("due", { mode: "string" }),
    high: boolean("high").notNull().default(false),
    note: text("note"),
    kind: taskKindEnum("kind").notNull().default("personal"),
    placeId: uuid("place_id").references(() => places.id, { onDelete: "set null" }),
    dependsOn: uuid("depends_on").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    fallbackPlaceIds: uuid("fallback_place_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** "HH:mm" window the task must happen in, if any. */
    windowStart: text("window_start"),
    windowEnd: text("window_end"),
    doneAt: timestamp("done_at", { mode: "date", withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("tasks_user_idx").on(t.userId)],
);

export const ruleSuggestions = pgTable(
  "rule_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    text: text("text").notNull(),
    source: text("source").notNull(),
    status: suggestionStatusEnum("status").notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [index("rule_suggestions_user_idx").on(t.userId)],
);

export const captures = pgTable(
  "captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    rawText: text("raw_text").notNull(),
    parsed: jsonb("parsed"),
    status: captureStatusEnum("status").notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [index("captures_user_idx").on(t.userId)],
);

export const resumeNotes = pgTable(
  "resume_notes",
  {
    userId: userRef(),
    area: text("area").notNull(),
    note: text("note").notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.area] })],
);

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    date: date("date", { mode: "string" }).notNull(),
    version: integer("version").notNull(),
    /** Only ever written after validatePlan passes. */
    plan: jsonb("plan").notNull(),
    model: text("model"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("plans_user_date_version_uq").on(t.userId, t.date, t.version)],
);

export const days = pgTable(
  "days",
  {
    userId: userRef(),
    date: date("date", { mode: "string" }).notNull(),
    gate: jsonb("gate"),
    body: jsonb("body"),
    /** Keyed by block index. */
    outcomes: jsonb("outcomes"),
    reflection: jsonb("reflection"),
    energy: integer("energy"),
    bedtime: text("bedtime"),
    notes: text("notes"),
    experiment: text("experiment"),
    /** Unplanned activity the user logged: [{ title, area, start, end, at }] (v4 `entries`). */
    entries: jsonb("entries"),
    /** Note for the Director about this day, left at the previous evening's shutdown. */
    planNote: text("plan_note"),
    /**
     * Blocks marked "Didn't Work" with the user's note: [{ title, start, end, area, kind, taskId,
     * note, at }]. Kept here so a replan that replaces the block does not lose them.
     */
    didntWork: jsonb("didnt_work"),
    /** Time-bound plans from brain dumps, planned like calendar events: [{ id, title, start, end, allDay, area, placeId }]. */
    commitments: jsonb("commitments"),
    /** Replan notes in the user's words, for rule learning: [{ note, at }]. */
    replanNotes: jsonb("replan_notes"),
    /** The user marked this a training (true) or rest (false) day; null follows their week. */
    training: boolean("training"),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

export const ingestTokens = pgTable(
  "ingest_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    /** sha256 of the token; the raw token is shown once. */
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: createdAt(),
    revokedAt: timestamp("revoked_at", { mode: "date", withTimezone: true }),
  },
  (t) => [index("ingest_tokens_user_idx").on(t.userId)],
);

export const llmUsage = pgTable(
  "llm_usage",
  {
    userId: userRef(),
    /** The user's local date when the calls were made. */
    date: date("date", { mode: "string" }).notNull(),
    /** Plan generations started (each may make one retry call); the daily cap counts these. */
    generations: integer("generations").notNull().default(0),
    calls: integer("calls").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    estCostUsd: numeric("est_cost_usd", { precision: 10, scale: 4 }).notNull().default("0"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
);

export const tickLog = pgTable(
  "tick_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    kind: text("kind").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tick_log_user_kind_date_uq").on(t.userId, t.kind, t.date)],
);

/** Last fetched calendar events per user per date (DESIGN.md failure modes: calendar outage). */
export const calendarCache = pgTable(
  "calendar_cache",
  {
    userId: userRef(),
    date: date("date", { mode: "string" }).notNull(),
    events: jsonb("events").notNull(),
    fetchedAt: timestamp("fetched_at", { mode: "date", withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
);

// ---------- Food (T12) ----------

/**
 * Products looked up by barcode, shared by every user so each barcode is fetched from Open Food
 * Facts once (it allows 15 product reads a minute per server). Normalized by src/core/food.ts.
 */
export const foodProducts = pgTable("food_products", {
  /** Canonical barcode: digits only, 12-digit UPC-A padded to 13. */
  barcode: text("barcode").primaryKey(),
  /** Normalized product (name, brand, images, serving, nutrients), or null when not found. */
  product: jsonb("product"),
  source: text("source").notNull(),
  fetchedAt: timestamp("fetched_at", { mode: "date", withTimezone: true }).notNull().defaultNow(),
});

/** A user's own foods: scanned, typed, or saved from an estimate. Nutrients are per serving. */
export const foods = pgTable(
  "foods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    name: text("name").notNull(),
    brand: text("brand"),
    barcode: text("barcode"),
    /** https URL from Open Food Facts, or a small data: URL thumbnail the user took. */
    image: text("image"),
    /** "1 container (150 g)", "1 burrito", "100 g". */
    servingLabel: text("serving_label").notNull(),
    servingG: numeric("serving_g", { precision: 8, scale: 1 }),
    /** { kcal, protein, carbs, fat } for one serving. */
    nutrients: jsonb("nutrients").notNull(),
    /** Foods of one kind ("Ground beef"): the one bought or used last stands in for the rest. */
    kind: text("kind"),
    uses: integer("uses").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("foods_user_idx").on(t.userId),
    uniqueIndex("foods_user_barcode_uq").on(t.userId, t.barcode),
  ],
);

/** Saved meals: a name and a list of the user's foods with servings. */
export const meals = pgTable(
  "meals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    name: text("name").notNull(),
    image: text("image"),
    /** [{ foodId, servings }] */
    items: jsonb("items").notNull(),
    uses: integer("uses").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("meals_user_idx").on(t.userId)],
);

/** What the user ate: one row per logged meal or item, with nutrients fixed at log time. */
export const foodLog = pgTable(
  "food_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userRef(),
    /** The user's local date and "HH:mm" time. */
    date: date("date", { mode: "string" }).notNull(),
    time: text("time").notNull(),
    title: text("title").notNull(),
    /** [{ foodId, name, servings, servingLabel, image, nutrients }] with nutrients for the portion. */
    items: jsonb("items").notNull(),
    /** Sum of the items' nutrients. */
    totals: jsonb("totals").notNull(),
    /** barcode, food, meal, photo, text, or manual. */
    source: text("source").notNull(),
    mealId: uuid("meal_id").references(() => meals.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("food_log_user_date_idx").on(t.userId, t.date)],
);
