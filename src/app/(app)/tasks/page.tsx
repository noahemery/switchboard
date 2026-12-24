import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadTasksPage } from "@/server/tasks";
import { PageHeader } from "@/ui/PageHeader";
import { TasksView } from "./TasksView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Tasks | Switchboard" };

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ area?: string | string[] }>;
}) {
  const user = await requireUser();
  const { area } = await searchParams;
  if (!hasDatabase())
    return <Unavailable msg="Tasks need a database. Set DATABASE_URL and run the migrations." />;
  let data;
  try {
    data = await loadTasksPage(getDb(), user.id, typeof area === "string" ? area : null);
  } catch {
    return <Unavailable msg="Could not load your tasks. Try again in a minute." />;
  }
  return <TasksView data={data} />;
}

function Unavailable({ msg }: { msg: string }) {
  return (
    <main className="wrap">
      <PageHeader title="Tasks" />
      <section className="card">
        <p className="error">{msg}</p>
      </section>
    </main>
  );
}
