/**
 * Core domain types. Pure: no I/O, no framework imports.
 * Clock times are "HH:mm" strings in the user's IANA timezone; calendar instants are ISO 8601.
 */

/** "HH:mm", 24-hour, in the user's timezone. */
export type HHMM = string;

/** "yyyy-MM-dd" in the user's timezone. */
export type YMD = string;

/** A calendar event as the Director sees it. Times are ISO 8601 instants (UTC). */
export interface CalEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  calendarId?: string;
}

/** The prompt pair sent to the model. */
export interface PromptPair {
  system: string;
  user: string;
}

/** A JSON Schema object passed to the LLM as a tool input schema. */
export type JsonSchema = Record<string, unknown>;

export interface Area {
  key: string;
  label: string;
  color?: string;
}

export type DriveLevel = "steady" | "ambitious" | "all_out";

/** Optional daily reading. "off" means the plan's reading is always null. */
export interface ReadingSetting {
  kind: "off" | "bible" | "quote";
  /** Book being read through (bible). */
  book?: string;
  /** Reference of the last passage given, so the next one follows it. */
  lastRef?: string;
}

export interface Settings {
  tz: string;
  wake: HHMM;
  bedTarget: HHMM;
  dayEnd: HHMM;
  drive: DriveLevel;
  areas: Area[];
  rules: string[];
  priorities: string[];
  reading: ReadingSetting;
}

export interface UserProfile {
  name: string;
  /** One or two sentences about the user (school, job, clubs). Optional. */
  about?: string;
}

export interface Task {
  id: string;
  title: string;
  area: string;
  estimateMin?: number | null;
  due?: YMD | null;
  high?: boolean;
  note?: string | null;
  kind?: "errand" | "work" | "personal";
  /** Where it happens (errands). */
  placeId?: string | null;
  /** Task that must happen first. */
  dependsOn?: string | null;
  /** Places to try, in order, if the first one does not work. */
  fallbackPlaceIds?: string[];
  /** "HH:mm" window it must happen in. */
  windowStart?: HHMM | null;
  windowEnd?: HHMM | null;
}

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Opening hours per weekday; a missing day means closed, missing hours mean always open. */
export type WeekHours = Partial<Record<Weekday, Array<[HHMM, HHMM]>>>;

export interface Place {
  id: string;
  name: string;
  kind: string;
  address?: string | null;
  /** Free tags like "pharmacy" or "fuel pumps". */
  tags: string[];
  hours?: WeekHours | null;
}

/** One-way travel minutes between two places (saved both ways). */
export interface TravelTime {
  from: string;
  to: string;
  minutes: number;
}

export interface ResumeNote {
  area: string;
  note: string;
  updatedAt?: string;
}

export interface AlarmData {
  rang?: HHMM;
  up?: HHMM;
  mission?: string;
  reps?: number;
  snoozes?: number;
  sec?: number;
}

/** Parsed body data. Same keys as v4. */
export interface BodyData {
  sleepMin?: number;
  bed?: HHMM;
  wake?: HHMM;
  steps?: number;
  rhr?: number;
  hrv?: number;
  charge?: number;
  alarm?: AlarmData;
}

export const BLOCK_KINDS = [
  "fixed",
  "task",
  "meal",
  "travel",
  "routine",
  "break",
  "errand",
  "buffer",
] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export interface Block {
  start: HHMM;
  end: HHMM;
  title: string;
  area: string;
  kind: BlockKind;
  taskId: string | null;
  reason: string;
  /** Saved place the block happens at (errands), when known. */
  placeId?: string | null;
}

export interface Reading {
  reference: string;
  text: string;
  explanation: string;
}

export interface Plan {
  headline: string;
  top3: string[];
  blocks: Block[];
  headsUp: string[];
  learned: string[];
  reading: Reading | null;
}

export type OutcomeStatus = "done" | "partial" | "skipped" | "didnt_work";

export interface BlockOutcome {
  status: OutcomeStatus;
  reason?: string;
  at?: string;
}

/**
 * A block the user marked "Didn't Work", kept on the day (`days.didnt_work`) so it survives the
 * replan that replaces the block.
 */
export interface MissedBlock {
  start: HHMM;
  end: HHMM;
  title: string;
  area: string;
  kind: BlockKind;
  taskId?: string | null;
  placeId?: string | null;
  note: string;
  /** ISO instant it was marked. */
  at?: string;
}

/**
 * A time-bound plan from a brain dump ("Lakeside for a couple hours this afternoon"), kept on
 * its day (`days.commitments`) and planned like a calendar event.
 */
export interface Commitment {
  id: string;
  title: string;
  /** null with allDay (a deadline with no time). */
  start: HHMM | null;
  end: HHMM | null;
  allDay: boolean;
  area: string | null;
  placeId: string | null;
}

/** Unplanned activity the user logged. */
export interface UnplannedEntry {
  start: HHMM;
  end: HHMM;
  title: string;
  area?: string;
}

/** One past day: the plan that was followed plus what was logged. */
export interface DayRecord {
  date: YMD;
  plan?: Plan | null;
  /** Keyed by block index. */
  outcomes?: Record<string, BlockOutcome> | null;
  wakeAt?: HHMM | null;
  bedAt?: HHMM | null;
  energy?: number | null;
  body?: BodyData | null;
  alarm?: AlarmData | null;
  entries?: UnplannedEntry[];
  /** Blocks marked "Didn't Work", whether or not they are still on the plan. */
  didntWork?: MissedBlock[];
  reflection?: Record<string, string> | null;
  notes?: string | null;
  experiment?: string | null;
}

/** What is known about the day being planned before the plan exists. */
export interface TodayInfo {
  body?: BodyData | null;
  alarm?: AlarmData | null;
  /** Bedtime the night before, "HH:mm". */
  bedtimeLastNight?: HHMM | null;
  /** Note the user left for this day at the previous shutdown. */
  shutdownNote?: string | null;
  /** Blocks marked "Didn't Work" so far today (errand stops that failed). */
  misses?: MissedBlock[];
}

/** Everything the Director needs to plan one day. Plain data, no I/O. */
export interface DirectorContext {
  date: YMD;
  user: UserProfile;
  settings: Settings;
  /** Events touching this date (timed and all-day). */
  events: CalEvent[];
  /** Events in the next 14 days, for heads-ups. */
  upcoming: CalEvent[];
  /** Open tasks. */
  tasks: Task[];
  resumeNotes: ResumeNote[];
  /** Past days, most recent first (index 0 is yesterday). Up to 14. */
  history: DayRecord[];
  today?: TodayInfo;
  /** Saved places and the travel table, for errand routing. */
  places?: Place[];
  travel?: TravelTime[];
}
