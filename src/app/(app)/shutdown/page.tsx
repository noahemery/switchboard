import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadShutdown } from "@/server/shutdown";
import { PageHeader } from "@/ui/PageHeader";
import { ShutdownView } from "./ShutdownView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Shutdown | Switchboard" };

export default async function ShutdownPage() {
  const user = await requireUser();
  if (!hasDatabase())
    return (
      <main className="wrap">
        <PageHeader title="Shutdown" />
        <p className="note">Shutdown needs a database. Set DATABASE_URL and run the migrations.</p>
      </main>
    );
  const data = await loadShutdown(getDb(), user.id, serverNow());
  return <ShutdownView data={data} />;
}
