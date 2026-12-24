"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type CSSProperties } from "react";
import type { ResumeNoteView } from "@/server/tasks";
import { areaColor } from "@/ui/area";
import { PageHeader } from "@/ui/PageHeader";
import { SegNav, TASK_PAGES } from "@/ui/SegNav";
import { Toasts, useToasts } from "@/ui/Toasts";
import { saveResumeNoteAction } from "./actions";

export function NotesView({ notes }: { notes: ResumeNoteView[] }) {
  const { toasts, toast, dismiss } = useToasts();
  return (
    <main className="wrap">
      <PageHeader title="Resume Notes" />
      <SegNav items={TASK_PAGES} current="/notes" label="Tasks or notes" />
      <p className="note" style={{ margin: "10px 2px 14px" }}>
        When you stop working on something, write one line: what is next and what is blocking it.
        Today shows it when that area is up again.
      </p>
      {notes.length ? (
        notes.map((n) => (
          <NoteRow key={n.area} n={n} onError={(msg) => toast(msg, { bad: true })} />
        ))
      ) : (
        <section className="card empty small">
          <p>
            Add areas in <Link href="/onboarding">Setup</Link> to keep a note for each one.
          </p>
        </section>
      )}
      <Toasts items={toasts} onDismiss={dismiss} />
    </main>
  );
}

/** Saves on blur when the text changed (v4 AutoText). */
export function NoteRow({ n, onError }: { n: ResumeNoteView; onError: (msg: string) => void }) {
  const [value, setValue] = useState(n.note);
  const [updated, setUpdated] = useState(n.updated);
  const saved = useRef(n.note);
  const [pending, startTransition] = useTransition();
  const id = `rn-${n.area}`;

  const save = () => {
    if (value.trim() === saved.current.trim()) return;
    startTransition(async () => {
      const res = await saveResumeNoteAction(n.area, value);
      if (!res.ok) return onError(res.errors[0] ?? "Could not save that note.");
      saved.current = res.value.note;
      setUpdated(res.value.updated);
    });
  };

  const color = areaColor(n.area, [{ key: n.area, label: n.label, color: n.color }]);
  return (
    <div className="rn">
      <label className="lab" htmlFor={id} style={{ "--c": color } as CSSProperties}>
        <span className="dot" />
        {n.label}
      </label>
      <div style={{ marginTop: 8 }}>
        <textarea
          id={id}
          className="field"
          rows={2}
          maxLength={2000}
          placeholder="Next: ... Blocked by: ..."
          value={value}
          onChange={(e) => setValue(e.currentTarget.value)}
          onBlur={save}
        />
      </div>
      <div className="when" aria-live="polite">
        {pending ? "Saving..." : updated ? `Updated ${updated}` : null}
      </div>
    </div>
  );
}
