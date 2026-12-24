"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { saveCalendarSelection } from "@/server/calendars";

const input = z.object({ calendar: z.array(z.string().min(1).max(512)).max(100) });

export async function saveCalendarsAction(formData: FormData) {
  const user = await requireUser();
  const { calendar } = input.parse({ calendar: formData.getAll("calendar") });
  const result = await saveCalendarSelection(user.id, calendar);
  redirect(result.ok ? "/settings?saved=calendars" : `/settings?error=${result.error}`);
}
