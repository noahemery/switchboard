import { requireUser } from "@/server/auth";
import { loadCalendarChoices } from "@/server/calendars";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadOnboarding } from "@/server/onboarding";
import { PageHeader } from "@/ui/PageHeader";
import { OnboardingForm } from "./OnboardingForm";

export const dynamic = "force-dynamic";

export const metadata = { title: "Get Started | Switchboard" };

export default async function OnboardingPage() {
  const user = await requireUser();
  if (!hasDatabase())
    return (
      <main className="wrap flow-page">
        <PageHeader title="Get Started" settings={false} />
        <p className="note">Setup needs a database. Set DATABASE_URL and run the migrations.</p>
      </main>
    );
  const [view, choices] = await Promise.all([
    loadOnboarding(getDb(), user.id),
    loadCalendarChoices(user.id),
  ]);
  return (
    <OnboardingForm
      view={view}
      calendars={choices.calendars.map((c) => ({
        id: c.id,
        name: c.name,
        primary: !!c.primary,
        color: c.color ?? null,
      }))}
      selected={choices.selected}
      calendarError={choices.needsReauth ? "Google Calendar is disconnected." : choices.error}
    />
  );
}
