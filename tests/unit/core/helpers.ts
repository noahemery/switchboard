import { localToInstant } from "@/core/time";
import type { Block, CalEvent, DirectorContext, Plan } from "@/core/types";

export const TZ = "America/Chicago";

/** A generic (non-Riley) context. Times in events are local "HH:mm" on ctx.date in TZ. */
export function makeCtx(over: Partial<DirectorContext> = {}): DirectorContext {
  return {
    date: "2026-10-05",
    user: { name: "Jordan" },
    settings: {
      tz: TZ,
      wake: "07:00",
      bedTarget: "23:00",
      dayEnd: "22:00",
      drive: "steady",
      areas: [
        { key: "school", label: "School" },
        { key: "work", label: "Work" },
        { key: "personal", label: "Personal" },
      ],
      rules: [],
      priorities: [],
      reading: { kind: "off" },
    },
    events: [],
    upcoming: [],
    tasks: [
      { id: "t1", title: "Essay draft", area: "school", estimateMin: 60 },
      { id: "t2", title: "Laundry", area: "personal", estimateMin: 30 },
    ],
    resumeNotes: [],
    history: [],
    ...over,
  };
}

export function event(
  title: string,
  start: string,
  end: string,
  date = "2026-10-05",
  tz = TZ,
): CalEvent {
  return {
    id: `ev-${title}`,
    title,
    start: localToInstant(date, start, tz).toISOString(),
    end: localToInstant(date, end, tz).toISOString(),
    allDay: false,
  };
}

export function block(
  start: string,
  end: string,
  title: string,
  over: Partial<Record<keyof Block, unknown>> = {},
) {
  return { start, end, title, area: "school", kind: "task", taskId: null, reason: "", ...over };
}

export function rawPlan(blocks: unknown[], over: Partial<Record<keyof Plan, unknown>> = {}) {
  return {
    headline: "A day.",
    top3: ["Essay draft"],
    blocks,
    headsUp: [],
    learned: [],
    reading: null,
    ...over,
  };
}
