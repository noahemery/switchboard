import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadFood } from "@/server/food";
import { needsOnboarding } from "@/server/onboarding";
import { redirect } from "next/navigation";
import { PageHeader } from "@/ui/PageHeader";
import { FoodView } from "./FoodView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Food | Switchboard" };

export default async function FoodPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const user = await requireUser();
  if (!hasDatabase())
    return (
      <main className="wrap">
        <PageHeader title="Food" />
        <p className="note">Food needs a database. Set DATABASE_URL and run the migrations.</p>
      </main>
    );
  // Setup sets the time zone; without it, food would land on the wrong day.
  if (await needsOnboarding(getDb(), user.id)) redirect("/onboarding");
  const { date } = await searchParams;
  const data = await loadFood(getDb(), user.id, serverNow(), date);
  // A new key per day resets open sheets and drafts when the user moves between days.
  return <FoodView key={data.date} data={data} />;
}
