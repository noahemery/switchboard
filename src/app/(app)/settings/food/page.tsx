import { averageSteps, parseProfile } from "@/core/nutrition";
import { addDaysYmd } from "@/core/time";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { userDay } from "@/server/log";
import { needsOnboarding } from "@/server/onboarding";
import { redirect } from "next/navigation";
import { getDaysInRange } from "@/server/repos/days";
import { getSettings } from "@/server/repos/settings";
import { PageHeader } from "@/ui/PageHeader";
import { GoalsForm } from "./GoalsForm";

export const dynamic = "force-dynamic";

export const metadata = { title: "Food Goals | Switchboard" };

export default async function FoodGoalsPage() {
  const user = await requireUser();
  const header = (
    <PageHeader title="Food Goals" settings={false} back={{ href: "/food", label: "Food" }} />
  );
  if (!hasDatabase())
    return (
      <main className="wrap">
        {header}
        <p className="note">Food goals need a database. Set DATABASE_URL.</p>
      </main>
    );
  const db = getDb();
  if (await needsOnboarding(db, user.id)) redirect("/onboarding");
  const { local } = await userDay(db, user.id, serverNow());
  const [s, days] = await Promise.all([
    getSettings(db, user.id),
    getDaysInRange(db, user.id, addDaysYmd(local.date, -7), local.date),
  ]);
  const steps = averageSteps(
    days
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => (d.body as { steps?: number } | null)?.steps),
  );
  return (
    <main className="wrap">
      {header}
      <GoalsForm
        initial={parseProfile(s?.nutrition, Number(local.date.slice(0, 4)))}
        year={Number(local.date.slice(0, 4))}
        steps={steps}
      />
    </main>
  );
}
