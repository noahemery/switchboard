import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadLog } from "@/server/log";
import { PageHeader } from "@/ui/PageHeader";
import { LogView } from "./LogView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Log | Switchboard" };

export default async function LogPage() {
  const user = await requireUser();
  if (!hasDatabase())
    return (
      <main className="wrap">
        <PageHeader title="Log" />
        <p className="note">The log needs a database. Set DATABASE_URL and run the migrations.</p>
      </main>
    );
  const data = await loadLog(getDb(), user.id, serverNow());
  return <LogView data={data} />;
}
