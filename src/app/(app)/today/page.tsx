import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { getEnv } from "@/server/env";
import { needsOnboarding } from "@/server/onboarding";
import { loadToday } from "@/server/today";
import { redirect } from "next/navigation";
import { PageHeader } from "@/ui/PageHeader";
import { TodayView } from "./TodayView";

// Reads env and the clock at request time, never at build time.
export const dynamic = "force-dynamic";

export const metadata = { title: "Today | Switchboard" };

export default async function TodayPage() {
  const user = await requireUser();
  if (!hasDatabase())
    return (
      <main className="wrap">
        <PageHeader title="Today" />
        <p className="note">Today needs a database. Set DATABASE_URL and run the migrations.</p>
      </main>
    );
  if (await needsOnboarding(getDb(), user.id)) redirect("/onboarding");
  const now = serverNow();
  const data = await loadToday(getDb(), user.id, now);
  return (
    <TodayView data={data} nowMs={now.getTime()} vapidKey={getEnv().VAPID_PUBLIC_KEY ?? null} />
  );
}
