import demoLightFriday from "@fixtures/calendar/demo-light-friday.json";
import demoWeekday from "@fixtures/calendar/demo-weekday.json";
import precheckDay from "@fixtures/calendar/precheck-day.json";
import { addDaysYmd, instantToLocal, localToInstant } from "@/core/time";
import type { CalEvent } from "@/core/types";
import type { CalendarAdapter, CalendarInfo } from "./types";

interface FixtureEvent {
  id: string;
  title: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  location?: string;
}

export interface CalendarFixture {
  name: string;
  description?: string;
  tz: string;
  events: FixtureEvent[];
}

export const calendarFixtures: Record<string, CalendarFixture> = {
  "demo-weekday": demoWeekday,
  "demo-light-friday": demoLightFriday,
  "precheck-day": precheckDay,
};

/** Calendars the mock adapter offers in Settings. Only "mock" has events. */
export const mockCalendars: CalendarInfo[] = [
  { id: "mock", name: "Demo Calendar", primary: true, color: "#4285F4" },
  { id: "mock-clubs", name: "Demo Clubs", primary: false, color: "#0B8043" },
];

/**
 * Mock calendar: repeats a fixture's events on every local day that touches [from, to),
 * in the fixture's timezone. Events that do not overlap the range are dropped.
 */
export function createMockCalendar(fixtureName = "demo-weekday"): CalendarAdapter {
  const fixture = calendarFixtures[fixtureName];
  if (!fixture) throw new Error(`Unknown calendar fixture: ${fixtureName}`);
  const { tz } = fixture;

  async function listEvents(_userId: string, from: Date, to: Date): Promise<CalEvent[]> {
    const events: CalEvent[] = [];
    const lastDay = instantToLocal(to, tz).date;
    let ymd = instantToLocal(from, tz).date;

    for (let i = 0; i < 400 && ymd <= lastDay; i++, ymd = addDaysYmd(ymd, 1)) {
      const nextYmd = addDaysYmd(ymd, 1);
      for (const e of fixture!.events) {
        const allDay = e.allDay ?? false;
        const start = localToInstant(ymd, allDay ? "00:00" : (e.start ?? "00:00"), tz);
        const end = allDay
          ? localToInstant(nextYmd, "00:00", tz)
          : localToInstant(ymd, e.end ?? "00:00", tz);
        if (end <= from || start >= to) continue;
        events.push({
          id: `${e.id}-${ymd}`,
          title: e.title,
          start: start.toISOString(),
          end: end.toISOString(),
          allDay,
          ...(e.location ? { location: e.location } : {}),
          calendarId: "mock",
        });
      }
    }
    return events.sort((a, b) => a.start.localeCompare(b.start));
  }

  return {
    async listCalendars() {
      return mockCalendars.map((c) => ({ ...c }));
    },
    listEvents,
    async fetchEvents(userId, from, to) {
      return {
        events: await listEvents(userId, from, to),
        source: "live",
        needsReauth: false,
        warnings: [],
      };
    },
  };
}
