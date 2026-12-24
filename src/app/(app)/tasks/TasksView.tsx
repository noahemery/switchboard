"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition, type CSSProperties, type FormEvent } from "react";
import {
  captureArea,
  ESTIMATE_CHOICES,
  estimateLabel,
  groupTasksByArea,
  taskMeta,
} from "@/core/tasks";
import type { Area } from "@/core/types";
import type { TasksPageData, TaskView } from "@/server/tasks";
import { areaColor, areaLabel } from "@/ui/area";
import { CheckIcon as Check, PlusIcon, TasksIcon } from "@/ui/icons";
import { PageHeader } from "@/ui/PageHeader";
import { SegNav, TASK_PAGES } from "@/ui/SegNav";
import { Sheet } from "@/ui/Sheet";
import { Toasts, useToasts } from "@/ui/Toasts";
import { completeTaskAction, createTaskAction, deleteTaskAction, editTaskAction } from "./actions";

type SheetState = { type: "edit"; id: string } | { type: "quick" } | null;
type Notify = ReturnType<typeof useToasts>["toast"];

const CheckIcon = <Check />;

export function TasksView({ data }: { data: TasksPageData }) {
  const { areas, filter, today } = data;
  const [sheet, setSheet] = useState<SheetState>(null);
  const [showDone, setShowDone] = useState(false);
  const { toasts, toast, dismiss } = useToasts();
  const [, startTransition] = useTransition();
  const [overrides, setOverride] = useOptimistic(
    {} as Record<string, boolean>,
    (s, o: { id: string; done: boolean }) => ({ ...s, [o.id]: o.done }),
  );

  const all = [...data.open, ...data.done].map((t) =>
    t.id in overrides ? { ...t, done: overrides[t.id]! } : t,
  );
  const open = all.filter((t) => !t.done);
  const done = all.filter((t) => t.done);
  const totalOpen = Object.values(data.openByArea).reduce((a, b) => a + b, 0);

  const setDone = (t: TaskView, value: boolean, withUndo = true) => {
    startTransition(async () => {
      setOverride({ id: t.id, done: value });
      const res = await completeTaskAction(t.id, value);
      if (!res.ok) return toast(res.errors[0] ?? "Could not update the task.", { bad: true });
      if (value && withUndo) toast("Task done", { undo: () => setDone(t, false, false) });
      else if (!value && withUndo) toast("Task reopened");
    });
  };

  const editing = sheet?.type === "edit" ? all.find((t) => t.id === sheet.id) : undefined;

  return (
    <main className="wrap">
      <PageHeader title="Tasks" />
      <SegNav items={TASK_PAGES} current="/tasks" label="Tasks or notes" />

      {areas.length > 0 ? (
        <nav className="chips scroll-x" aria-label="Filter by area" style={{ marginTop: 8 }}>
          <Link
            href="/tasks"
            className={filter ? "chip" : "chip on"}
            aria-current={filter ? undefined : "page"}
            aria-label={`All, ${totalOpen} open`}
          >
            All
            <span className="count" aria-hidden="true">
              {totalOpen}
            </span>
          </Link>
          {areas.map((a) => (
            <Link
              key={a.key}
              href={`/tasks?area=${encodeURIComponent(a.key)}`}
              className={filter === a.key ? "chip on" : "chip"}
              aria-current={filter === a.key ? "page" : undefined}
              aria-label={`${a.label}, ${data.openByArea[a.key] ?? 0} open`}
            >
              {a.label}
              {data.openByArea[a.key] ? (
                <span className="count" aria-hidden="true">
                  {data.openByArea[a.key]}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
      ) : (
        <p className="note">
          Add areas in <Link href="/onboarding">Setup</Link> to sort tasks.
        </p>
      )}

      {open.length ? (
        groupTasksByArea(open, areas).map((g) => (
          <section key={g.area} aria-label={areaLabel(g.area, areas)}>
            <div className="area-h" style={{ "--c": areaColor(g.area, areas) } as CSSProperties}>
              <span className="dot" />
              {areaLabel(g.area, areas)}
              <span className="n">{g.tasks.length}</span>
            </div>
            <div className="group">
              {g.tasks.map((t) => (
                <TaskRow
                  key={t.id}
                  t={t}
                  today={today}
                  onToggle={() => setDone(t, !t.done)}
                  onOpen={() => setSheet({ type: "edit", id: t.id })}
                />
              ))}
            </div>
          </section>
        ))
      ) : (
        <section className="card empty" style={{ marginTop: 14 }}>
          <div className="art">
            <TasksIcon />
          </div>
          <h2>All Clear</h2>
          <p>
            {filter
              ? "Nothing open in this area. Tap + to add a task."
              : "Nothing open. Tap + to add what is on your mind."}
          </p>
        </section>
      )}

      {done.length ? (
        <section aria-label="Done tasks" style={{ marginTop: 18 }}>
          <button
            type="button"
            className="linkbtn"
            aria-expanded={showDone}
            onClick={() => setShowDone(!showDone)}
          >
            {showDone ? "Hide" : "Show"} Done ({done.length})
          </button>
          {showDone ? (
            <div className="group">
              {done.map((t) => (
                <TaskRow
                  key={t.id}
                  t={t}
                  today={today}
                  onToggle={() => setDone(t, !t.done)}
                  onOpen={() => setSheet({ type: "edit", id: t.id })}
                />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      <button
        type="button"
        className="fab"
        aria-label="Capture a task"
        onClick={() => setSheet({ type: "quick" })}
      >
        <PlusIcon />
      </button>

      {sheet?.type === "quick" ? (
        <QuickSheet
          areas={areas}
          area={captureArea(filter, areas)}
          onClose={() => setSheet(null)}
          toast={toast}
        />
      ) : null}
      {sheet?.type === "edit" ? (
        <EditSheet
          key={sheet.id}
          t={editing}
          areas={areas}
          onClose={() => setSheet(null)}
          toast={toast}
          onToggle={(t) => setDone(t, !t.done)}
        />
      ) : null}
      <Toasts items={toasts} onDismiss={dismiss} />
    </main>
  );
}

function TaskRow({
  t,
  today,
  onToggle,
  onOpen,
}: {
  t: TaskView;
  today: string;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { meta, late } = taskMeta(t, today);
  return (
    <div className={t.done ? "task done" : "task"}>
      <button
        type="button"
        className={t.done ? "chk dn" : "chk"}
        aria-label={`${t.done ? "Reopen" : "Complete"} ${t.title}`}
        onClick={onToggle}
      >
        {t.done ? CheckIcon : null}
      </button>
      <button type="button" className="body" onClick={onOpen}>
        <div className="title">
          {t.title}
          {t.high ? <span className="flag">High</span> : null}
        </div>
        {meta || late ? (
          <div className="meta">
            {meta}
            {late ? <span className="late"> overdue</span> : null}
          </div>
        ) : null}
      </button>
    </div>
  );
}

function QuickSheet({
  areas,
  area,
  onClose,
  toast,
}: {
  areas: Area[];
  area: string | null;
  onClose: () => void;
  toast: Notify;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const label = areaLabel(area, areas);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = await createTaskAction({ title, area });
      if (!res.ok) return setError(res.errors[0] ?? "Could not add the task.");
      onClose();
      toast(area ? `Added to ${label}` : "Task added");
    });
  };
  return (
    <Sheet title="Capture" onClose={onClose}>
      <form onSubmit={submit}>
        <input
          className="field"
          aria-label="What is on your mind?"
          placeholder="What is on your mind?"
          value={title}
          onChange={(e) => setTitle(e.currentTarget.value)}
          maxLength={200}
          autoFocus
          required
        />
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="note">
          The Director fits it into a day. Open it later to add a due date or estimate.
        </p>
        <div style={{ marginTop: 10 }}>
          <button className="primary" type="submit" disabled={pending || !title.trim()}>
            {area ? `Add To ${label}` : "Add Task"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function EditSheet({
  t,
  areas,
  onClose,
  toast,
  onToggle,
}: {
  t: TaskView | undefined;
  areas: Area[];
  onClose: () => void;
  toast: Notify;
  onToggle: (t: TaskView) => void;
}) {
  const [form, setForm] = useState(() => ({
    title: t?.title ?? "",
    area: t?.area ?? areas[0]?.key ?? "",
    est: t?.estimateMin ? String(t.estimateMin) : "",
    due: t?.due ?? "",
    high: t?.high ?? false,
    note: t?.note ?? "",
  }));
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!t)
    return (
      <Sheet title="Edit Task" onClose={onClose}>
        <p className="note">This task was deleted.</p>
      </Sheet>
    );

  const estimates = [
    ...new Set<number>([...ESTIMATE_CHOICES, ...(t.estimateMin ? [t.estimateMin] : [])]),
  ].sort((a, b) => a - b);
  const knownArea = areas.some((a) => a.key === form.area);

  const save = (e: FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = await editTaskAction(t.id, {
        title: form.title,
        area: form.area || null,
        estimateMin: form.est ? Number(form.est) : null,
        due: form.due || null,
        high: form.high,
        note: form.note,
      });
      if (!res.ok) return setError(res.errors.join(" "));
      onClose();
      toast("Task saved");
    });
  };
  const remove = () => {
    if (!confirm) return setConfirm(true);
    startTransition(async () => {
      const res = await deleteTaskAction(t.id);
      if (!res.ok) return setError(res.errors[0] ?? "Could not delete the task.");
      onClose();
      toast("Task deleted");
    });
  };

  return (
    <Sheet title="Edit Task" onClose={onClose}>
      <form onSubmit={save}>
        <label className="f" htmlFor="tt">
          Task
        </label>
        <input
          id="tt"
          className="field"
          value={form.title}
          maxLength={200}
          required
          onChange={(e) => setForm({ ...form, title: e.currentTarget.value })}
        />
        <div className="row2">
          <div>
            <label className="f" htmlFor="ta">
              Area
            </label>
            <select
              id="ta"
              className="field"
              value={form.area}
              onChange={(e) => setForm({ ...form, area: e.currentTarget.value })}
            >
              {!knownArea ? (
                <option value={form.area}>{areaLabel(form.area || null, areas)}</option>
              ) : null}
              {areas.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="f" htmlFor="te">
              Time estimate
            </label>
            <select
              id="te"
              className="field"
              value={form.est}
              onChange={(e) => setForm({ ...form, est: e.currentTarget.value })}
            >
              <option value="">No estimate</option>
              {estimates.map((n) => (
                <option key={n} value={String(n)}>
                  {estimateLabel(n)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="f" htmlFor="td">
          Due date
        </label>
        <input
          id="td"
          className="field"
          type="date"
          value={form.due}
          onChange={(e) => setForm({ ...form, due: e.currentTarget.value })}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={form.high}
            onChange={(e) => setForm({ ...form, high: e.currentTarget.checked })}
          />
          <span>High priority</span>
        </label>
        <label className="f" htmlFor="tn">
          Notes for the Director
        </label>
        <textarea
          id="tn"
          className="field"
          rows={2}
          maxLength={500}
          value={form.note}
          onChange={(e) => setForm({ ...form, note: e.currentTarget.value })}
        />
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
          <button className="primary" type="submit" disabled={pending}>
            Save Task
          </button>
          <button
            type="button"
            className="ghost"
            disabled={pending}
            onClick={() => {
              onToggle(t);
              onClose();
            }}
          >
            {t.done ? "Reopen Task" : "Mark Done"}
          </button>
          <button type="button" className="danger" disabled={pending} onClick={remove}>
            {confirm ? "Tap Again To Delete" : "Delete Task"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
