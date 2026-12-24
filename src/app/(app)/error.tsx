"use client";

import Link from "next/link";
import { useEffect } from "react";

/** A page failed to load. The installed app has no browser buttons, so offer a way on. */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="wrap">
      <section className="card empty" role="alert">
        <h2>Something Went Wrong</h2>
        <p>This page did not load. Your data is safe. Try again, or go back to Today.</p>
        <div className="stack" style={{ gap: 8 }}>
          <button className="primary" onClick={() => retry()}>
            Try Again
          </button>
          <Link className="ghost btn" href="/today">
            Go To Today
          </Link>
        </div>
      </section>
    </main>
  );
}
