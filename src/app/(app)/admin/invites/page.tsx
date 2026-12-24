import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { listInvites } from "@/server/repos/invites";
import { PageHeader } from "@/ui/PageHeader";
import { createInviteAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata = { title: "Invite Codes | Switchboard" };

const errors: Record<string, string> = {
  input: "Uses must be a whole number from 1 to 100.",
  no_db: "Invite codes need a database. Set DATABASE_URL and run the migrations.",
  create:
    "Could not create that code. It may already exist, or it has characters other than letters, numbers, and dashes.",
};

async function loadInvites() {
  if (!hasDatabase()) return null;
  try {
    return await listInvites(getDb());
  } catch {
    return null;
  }
}

export default async function InvitesPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; error?: string }>;
}) {
  const user = await requireUser();
  if (!user.isAdmin) notFound();
  const params = await searchParams;
  const invites = await loadInvites();

  return (
    <main className="wrap">
      <PageHeader
        title="Invite Codes"
        settings={false}
        back={{ href: "/settings", label: "Settings" }}
      />

      <section className="card stack">
        <h2>New Code</h2>
        {params.created ? (
          <p>
            Created <strong className="mono">{params.created}</strong>. Share it with the person you
            are inviting.
          </p>
        ) : null}
        {params.error && errors[params.error] ? (
          <p className="error" role="alert">
            {errors[params.error]}
          </p>
        ) : null}
        <form action={createInviteAction} className="stack">
          <label className="stack" style={{ gap: 6 }}>
            <span className="label">Uses</span>
            <input
              className="field"
              name="uses"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              defaultValue={1}
            />
          </label>
          <label className="stack" style={{ gap: 6 }}>
            <span className="label">Custom Code (Optional)</span>
            <input
              className="field mono"
              name="code"
              autoComplete="off"
              placeholder="Leave blank for a random code"
              maxLength={64}
            />
          </label>
          <button className="primary" type="submit">
            Create Code
          </button>
        </form>
      </section>

      <section className="card">
        <h2>Codes</h2>
        {invites === null ? (
          <p className="note">{errors.no_db}</p>
        ) : invites.length === 0 ? (
          <p className="note">No codes yet.</p>
        ) : (
          <ul className="list">
            {invites.map((i) => (
              <li key={i.code}>
                <span className="mono">{i.code}</span>
                <span className="note">
                  {i.usesLeft} {i.usesLeft === 1 ? "use" : "uses"} left
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
