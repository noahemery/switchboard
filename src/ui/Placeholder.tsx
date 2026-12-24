import type { ReactNode } from "react";
import { PageHeader } from "./PageHeader";
interface PlaceholderProps {
  title: string;
  task: string;
  children?: ReactNode;
}

/** Placeholder page body used by T0 routes until their task fills them in. */
export function Placeholder({ title, task, children }: PlaceholderProps) {
  return (
    <main className="wrap">
      <PageHeader title={title} />
      <section className="card">
        <p>This page is a placeholder.</p>
        <p className="note">Coming in {task}.</p>
        {children}
      </section>
    </main>
  );
}
