import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth";
import { isMockMode } from "@/server/env";
import { gateErrorMessage } from "@/server/invite-gate";
import { demoSignInAction, newDemoSignInAction, googleSignInAction } from "./actions";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sign In | Switchboard" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reconnect?: string; deleted?: string }>;
}) {
  const params = await searchParams;
  const reconnect = params.reconnect === "1";
  if (!reconnect && (await getSessionUser())) redirect("/today");

  const mock = isMockMode();
  const error = gateErrorMessage(params.error);

  return (
    <main className="wrap" style={{ paddingBottom: 40 }}>
      <header className="hero">
        {/* eslint-disable-next-line @next/next/no-img-element -- static app icon, no resizing needed */}
        <img src="/icon-192.png" alt="" width={76} height={76} />
        <h1>Switchboard</h1>
        <p>Your day, planned from your calendar, tasks, and history.</p>
        {mock ? <span className="badge">Mock Mode</span> : null}
      </header>
      <section className="card stack">
        <h2>Sign In</h2>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {params.deleted === "1" ? (
          <p className="note" role="status">
            Your account and all of its data were deleted.
          </p>
        ) : null}
        {reconnect ? (
          <p className="note">Sign in with Google again to reconnect your calendar.</p>
        ) : null}
        {mock ? (
          <form action={demoSignInAction} className="stack">
            <p className="note">Mock mode skips Google and signs you in as the demo user.</p>
            <button className="primary" type="submit">
              Sign In As Demo User
            </button>
            <button className="ghost" type="submit" formAction={newDemoSignInAction}>
              Try As A New User
            </button>
          </form>
        ) : (
          <form action={googleSignInAction} className="stack">
            <label className="stack" style={{ gap: 6 }}>
              <span className="label">Invite Code</span>
              <input
                className="field mono"
                name="code"
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="New here? Enter your code"
                maxLength={64}
              />
            </label>
            <p className="note">
              Returning users and admins can leave this blank. Switchboard reads your Google
              Calendar and never changes it.
            </p>
            <button className="primary" type="submit">
              Continue With Google
            </button>
          </form>
        )}
      </section>
      <p className="note" style={{ textAlign: "center", marginTop: 18 }}>
        <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
      </p>
    </main>
  );
}
