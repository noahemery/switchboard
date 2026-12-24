/** Calendar selection for Settings: which of the user's calendars feed planning. */
import { listCalendars, type CalendarInfo } from "@/adapters/calendar";
import { ReauthRequiredError } from "@/adapters/google-oauth";
import { getDb, hasDatabase } from "@/server/db/client";
import { getSettings, setCalendarIds } from "@/server/repos/settings";

export interface CalendarChoices {
  calendars: CalendarInfo[];
  /** Ids that are on. An empty saved list means "primary only". */
  selected: string[];
  needsReauth: boolean;
  error: string | null;
  canSave: boolean;
}

/** Saved ids, or the primary calendar when nothing is saved yet. */
export function effectiveSelection(saved: string[], calendars: CalendarInfo[]): string[] {
  const known = new Set(calendars.map((c) => c.id));
  const kept = saved.filter((id) => known.has(id) || id === "primary");
  if (kept.length > 0) {
    // "primary" is Google's alias for the primary calendar's real id.
    const primary = calendars.find((c) => c.primary)?.id;
    return kept.map((id) => (id === "primary" && primary ? primary : id));
  }
  return calendars.filter((c) => c.primary).map((c) => c.id);
}

export async function loadCalendarChoices(userId: string): Promise<CalendarChoices> {
  const canSave = hasDatabase();
  let saved: string[] = [];
  if (canSave) {
    try {
      saved = (await getSettings(getDb(), userId))?.calendarIds ?? [];
    } catch {
      saved = [];
    }
  }
  try {
    const calendars = await listCalendars(userId);
    return {
      calendars,
      selected: effectiveSelection(saved, calendars),
      needsReauth: false,
      error: null,
      canSave,
    };
  } catch (err) {
    const needsReauth = err instanceof ReauthRequiredError;
    return {
      calendars: [],
      selected: saved,
      needsReauth,
      error: needsReauth ? null : "Could not load your calendars. Try again in a minute.",
      canSave,
    };
  }
}

/** Keeps only ids the user actually has, then saves them. */
export async function saveCalendarSelection(
  userId: string,
  ids: string[],
): Promise<{ ok: true } | { ok: false; error: "no_db" | "load_failed" | "none_selected" }> {
  if (!hasDatabase()) return { ok: false, error: "no_db" };
  let calendars: CalendarInfo[];
  try {
    calendars = await listCalendars(userId);
  } catch {
    return { ok: false, error: "load_failed" };
  }
  const known = new Set(calendars.map((c) => c.id));
  const keep = [...new Set(ids)].filter((id) => known.has(id));
  if (keep.length === 0) return { ok: false, error: "none_selected" };
  await setCalendarIds(getDb(), userId, keep);
  return { ok: true };
}
