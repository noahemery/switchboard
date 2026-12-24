import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { loadResumeNotes } from "@/server/tasks";
import { PageHeader } from "@/ui/PageHeader";
import { NotesView } from "./NotesView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Resume Notes | Switchboard" };

export default async function NotesPage() {
  const user = await requireUser();
  let error: string | null = null;
  let notes = null;
  if (!hasDatabase()) {
    error = "Resume notes need a database. Set DATABASE_URL and run the migrations.";
  } else {
    try {
      notes = await loadResumeNotes(getDb(), user.id);
    } catch {
      error = "Could not load your notes. Try again in a minute.";
    }
  }
  if (!notes)
    return (
      <main className="wrap">
        <PageHeader title="Resume Notes" />
        <section className="card">
          <p className="error">{error}</p>
        </section>
      </main>
    );
  return <NotesView notes={notes} />;
}
