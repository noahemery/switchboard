import Link from "next/link";

export const metadata = { title: "Not Found | Switchboard" };

/** Unknown links land here; the installed app has no back button, so link home. */
export default function NotFound() {
  return (
    <main className="wrap" style={{ paddingBottom: 40 }}>
      <section className="card empty" style={{ marginTop: 40 }}>
        <h2>Page Not Found</h2>
        <p>That link does not go anywhere in Switchboard.</p>
        <Link className="primary" href="/today">
          Go To Today
        </Link>
      </section>
    </main>
  );
}
