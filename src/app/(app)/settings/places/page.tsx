import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadPlacesPage } from "@/server/places";
import { PageHeader } from "@/ui/PageHeader";
import { PlacesView } from "./PlacesView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Places | Switchboard" };

export default async function PlacesPage() {
  const user = await requireUser();
  return (
    <main className="wrap">
      <PageHeader title="Places" settings={false} back={{ href: "/settings", label: "Settings" }} />
      {hasDatabase() ? (
        <PlacesView data={await loadPlacesPage(getDb(), user.id)} />
      ) : (
        <p className="note">Places need a database. Set DATABASE_URL and run the migrations.</p>
      )}
    </main>
  );
}
