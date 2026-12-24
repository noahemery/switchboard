import { isMockMode } from "@/server/env";
import { createGoogleCalendar } from "./google";
import { createMockCalendar } from "./mock";
import type { CalendarAdapter } from "./types";

export type { CalendarAdapter, CalendarFetch, CalendarInfo } from "./types";

export function getCalendar(): CalendarAdapter {
  return isMockMode() ? createMockCalendar() : createGoogleCalendar();
}

export function listEvents(userId: string, from: Date, to: Date) {
  return getCalendar().listEvents(userId, from, to);
}

export function fetchEvents(userId: string, from: Date, to: Date) {
  return getCalendar().fetchEvents(userId, from, to);
}

export function listCalendars(userId: string) {
  return getCalendar().listCalendars(userId);
}
