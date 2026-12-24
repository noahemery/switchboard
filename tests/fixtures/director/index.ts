/**
 * Director fixtures: a DirectorContext per named day. The matching mock LLM plan lives in
 * tests/fixtures/plans/<name>.json and is served by the mock LLM adapter.
 * Riley is a made-up student. Personal rules live only in fixtures, never in src/.
 */
import type { DirectorContext } from "@/core/types";
import lightFriday from "./light-friday.context.json";
import studentProfile from "./student-profile.json";
import studentWeekday from "./student-weekday.context.json";
import saturdayGameDay from "./saturday-game-day.context.json";

const withStudent = (day: object): DirectorContext =>
  ({
    user: studentProfile.user,
    settings: studentProfile.settings,
    tasks: studentProfile.tasks,
    resumeNotes: studentProfile.resumeNotes,
    upcoming: [],
    history: [],
    ...day,
  }) as unknown as DirectorContext;

export const directorFixtures: Record<string, { description: string; context: DirectorContext }> = {
  "student-weekday": {
    description: "Riley's Tuesday: BIO 210, Acme, Robotics Team meeting, short sleep.",
    context: withStudent(studentWeekday),
  },
  "light-friday": {
    description: "A generic student's light Friday: one class, start of fall break.",
    context: lightFriday as unknown as DirectorContext,
  },
  "saturday-game-day": {
    description: "Riley's Saturday: Robotics Team shop session, then the State football game.",
    context: withStudent(saturdayGameDay),
  },
};

/** A fresh copy so callers can mutate freely. */
export function loadDirectorFixture(name: string): DirectorContext {
  const f = directorFixtures[name];
  if (!f)
    throw new Error(
      `Unknown fixture "${name}". Available: ${Object.keys(directorFixtures).join(", ")}`,
    );
  return structuredClone(f.context);
}
