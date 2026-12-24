import type { CalEvent } from "@/core/types";

export interface CalendarInfo {
  id: string;
  name: string;
  primary: boolean;
  color?: string;
}

/** Events plus where they came from, so planning can add a heads-up when they are stale. */
export interface CalendarFetch {
  events: CalEvent[];
  /** live: fresh from the provider. cache: last saved copy. none: nothing available. */
  source: "live" | "cache" | "none";
  needsReauth: boolean;
  /** Plain sentences for Heads Up. */
  warnings: string[];
}

export interface CalendarAdapter {
  listCalendars(userId: string): Promise<CalendarInfo[]>;
  /** Events across the user's selected calendars that overlap [from, to). */
  listEvents(userId: string, from: Date, to: Date): Promise<CalEvent[]>;
  /** Like listEvents, but never throws on outages or revoked access; says what happened. */
  fetchEvents(userId: string, from: Date, to: Date): Promise<CalendarFetch>;
}
