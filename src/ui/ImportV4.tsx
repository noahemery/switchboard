"use client";

import { useState, useTransition } from "react";

interface Summary {
  tasks: number;
  skippedTasks: number;
  plans: number;
  days: number;
  resumeNotes: number;
  rules: number;
  warnings: string[];
}

/** Picks a v4 JSON export and posts it to /api/import. */
export function ImportV4({ onDone }: { onDone?: () => void }) {
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, start] = useTransition();

  const upload = (file: File) =>
    start(async () => {
      setMsg(null);
      try {
        const res = await fetch("/api/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: await file.text(),
        });
        const body = (await res.json()) as { ok: boolean; message?: string; summary?: Summary };
        if (!body.ok || !body.summary)
          return setMsg({ text: body.message ?? "Import failed.", bad: true });
        const s = body.summary;
        setMsg({
          text:
            `Imported ${s.tasks} tasks, ${s.plans} plans, ${s.days} days, ${s.resumeNotes} notes, and ${s.rules} rules.` +
            (s.skippedTasks ? ` Skipped ${s.skippedTasks} tasks you already had.` : "") +
            (s.warnings.length ? ` ${s.warnings.join(" ")}` : ""),
        });
        onDone?.();
      } catch {
        setMsg({ text: "Import failed. Try again.", bad: true });
      }
    });

  return (
    <div className="stack">
      <label className="f" htmlFor="import-file">
        v4 export file (JSON)
      </label>
      <input
        id="import-file"
        className="field"
        type="file"
        accept="application/json,.json"
        disabled={pending}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          if (f) upload(f);
        }}
      />
      {pending ? <p className="note">Importing...</p> : null}
      {msg ? (
        <p className={msg.bad ? "error" : "note"} role={msg.bad ? "alert" : "status"}>
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}
