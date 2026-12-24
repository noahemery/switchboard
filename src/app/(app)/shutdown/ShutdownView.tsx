"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { fmt12 } from "@/core/time";
import { OUTCOME_LABEL } from "@/core/today";
import type { OutcomeStatus, Plan } from "@/core/types";
import type { ShutdownData } from "@/server/shutdown";
import { setLogBadge } from "@/ui/badge";
import { PageHeader } from "@/ui/PageHeader";
import { Toasts, useToasts } from "@/ui/Toasts";
import { NoteRow } from "../notes/NotesView";
import { outcomeAction } from "../today/actions";
import type { GapQuestion } from "@/core/onboarding";
import {
  answerGapAction,
  decideSuggestionAction,
  planTomorrowAction,
  saveShutdownAction,
} from "./actions";

interface FormState {
  energy: number | null;
  bedtime: string;
  /** Bedtime is only saved once the user sets it or plans tomorrow (v4 saved it on Plan). */
  bedSet: boolean;
  reflection: Record<string, string>;
  notes: string;
  experiment: string;
  planNote: string;
}

const toInput = (f: FormState, withBed = f.bedSet) => ({
  energy: f.energy,
  ...(withBed ? { bedtime: f.bedtime || null } : {}),
  reflection: f.reflection,
  notes: f.notes,
  experiment: f.experiment,
  planNote: f.planNote,
});

export function ShutdownView({ data }: { data: ShutdownData }) {
  const { toasts, toast, dismiss } = useToasts();
  const [form, setForm] = useState<FormState>({
    energy: data.energy,
    bedtime: data.bedtime,
    bedSet: data.bedtimeSaved,
    reflection: data.answers,
    notes: data.notes,
    experiment: data.experiment,
    planNote: data.planNote,
  });
  const latest = useRef(form);
  const [planning, startPlan] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  const update = (patch: Partial<FormState>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setForm(next);
    return next;
  };
  /** Saves the whole form (v4 saved each field as it changed). */
  const save = async (state: FormState = latest.current) => {
    const r = await saveShutdownAction(toInput(state));
    if (!r.ok) toast(r.error, { bad: true });
  };

  const plan = () =>
    startPlan(async () => {
      setErr(null);
      const r = await planTomorrowAction(toInput(latest.current, true));
      if (!r.ok) setErr(r.error);
      else toast("Tomorrow is planned");
    });

  return (
    <main className="wrap">
      <PageHeader title="Shutdown" settings={false} back={{ href: "/log", label: "Log" }} />
      <p className="sub">About 5 minutes. Close out today, then hand tomorrow to the Director.</p>

      <h2>
        <Num n={1} />
        Close Out Today
      </h2>
      <CloseOut data={data} toast={toast} />

      <h2>
        <Num n={2} />
        How Was Today
      </h2>
      <section className="card">
        <p className="label" style={{ margin: "0 0 8px" }}>
          Energy level
        </p>
        <div className="seg big" role="group" aria-label="Energy level">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={form.energy === n}
              aria-label={`Energy ${n} of 5`}
              onClick={() => void save(update({ energy: n }))}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="scale" aria-hidden="true">
          <span>Drained</span>
          <span>Great</span>
        </div>
      </section>

      <h2>
        <Num n={3} />
        Reflect
      </h2>
      <section className="card">
        {data.questions.map((q, i) => (
          <div key={q}>
            <label className="serif-q" htmlFor={`rq${i}`}>
              {q}
            </label>
            <textarea
              id={`rq${i}`}
              className="field"
              rows={2}
              maxLength={2000}
              value={form.reflection[q] ?? ""}
              onChange={(e) =>
                update({ reflection: { ...latest.current.reflection, [q]: e.currentTarget.value } })
              }
              onBlur={() => void save()}
            />
          </div>
        ))}
        <label className="serif-q" htmlFor="dnotes">
          Notes: what happened, what you noticed
        </label>
        <textarea
          id="dnotes"
          className="field"
          rows={3}
          maxLength={2000}
          value={form.notes}
          onChange={(e) => update({ notes: e.currentTarget.value })}
          onBlur={() => void save()}
        />
        <label className="serif-q" htmlFor="dexp">
          Tomorrow I&apos;ll try (one experiment)
        </label>
        <input
          id="dexp"
          className="field"
          maxLength={200}
          placeholder="e.g. phone charging in another room"
          value={form.experiment}
          onChange={(e) => update({ experiment: e.currentTarget.value })}
          onBlur={() => void save()}
        />
      </section>

      {data.suggestions.length ? <Suggestions items={data.suggestions} toast={toast} /> : null}

      {data.gapQuestion ? (
        <GapCard key={data.gapQuestion.id} q={data.gapQuestion} toast={toast} />
      ) : null}

      {data.resumeNotes.length ? (
        <>
          <h2>Resume Notes</h2>
          <p className="note">Update the ones you touched today: what is next, what is blocking.</p>
          {data.resumeNotes.map((n) => (
            <NoteRow key={n.area} n={n} onError={(msg) => toast(msg, { bad: true })} />
          ))}
        </>
      ) : null}

      <h2>
        <Num n={4} />
        Tomorrow
      </h2>
      <section className="card">
        <label className="f" htmlFor="bed" style={{ marginTop: 0 }}>
          Going to bed at
        </label>
        <input
          id="bed"
          className="field"
          type="time"
          value={form.bedtime}
          onChange={(e) => update({ bedtime: e.currentTarget.value, bedSet: true })}
          onBlur={() => void save()}
        />
        <label className="f" htmlFor="tnote">
          Anything the Director should know about tomorrow?
        </label>
        <textarea
          id="tnote"
          className="field"
          rows={2}
          maxLength={400}
          placeholder="e.g. leaving work early for groceries"
          value={form.planNote}
          onChange={(e) => update({ planNote: e.currentTarget.value })}
          onBlur={() => void save()}
        />
        <div style={{ marginTop: 14 }}>
          <button className="primary" type="button" disabled={planning} onClick={plan}>
            {planning ? "Planning..." : data.tomorrowPlan ? "Replan Tomorrow" : "Plan Tomorrow"}
          </button>
        </div>
        {err ? (
          <p className="error" role="alert">
            {err}
          </p>
        ) : null}
      </section>
      {data.tomorrowPlan ? (
        <TomorrowPlan label={data.tomorrowLabel} plan={data.tomorrowPlan} />
      ) : null}
      <Toasts items={toasts} onDismiss={dismiss} />
    </main>
  );
}

const QUICK: OutcomeStatus[] = ["done", "partial", "skipped"];
const QUICK_LABEL: Record<string, string> = { done: "Done", partial: "Partly", skipped: "Skipped" };

/** Log today's leftover blocks in place, one tap each (research: a two-minute shutdown). */
function CloseOut({
  data,
  toast,
}: {
  data: ShutdownData;
  toast: ReturnType<typeof useToasts>["toast"];
}) {
  const router = useRouter();
  const [logged, setLogged] = useState<number[]>([]);
  const [pending, start] = useTransition();
  const left = data.unloggedBlocks.filter((b) => !logged.includes(b.index));
  useEffect(() => setLogBadge(left.length), [left.length]);

  const set = (index: number, title: string, status: OutcomeStatus | null) =>
    start(async () => {
      const r = await outcomeAction({ date: data.date, index, status });
      if (!r.ok) return toast(r.error, { bad: true });
      setLogged((l) => (status ? [...l, index] : l.filter((x) => x !== index)));
      if (status)
        toast(`${title}: ${OUTCOME_LABEL[status].toLowerCase()}`, {
          undo: () => set(index, title, null),
        });
      // Skips add a reflection question; the counts on Log change too.
      router.refresh();
    });

  return (
    <section className="card">
      <p style={{ margin: 0 }}>
        {left.length
          ? `${left.length} block${left.length === 1 ? " is" : "s are"} not logged yet. Skipped or partial work goes back to the Director.`
          : data.hasPlan
            ? "Everything on today's plan is logged."
            : "No plan today, so nothing to close out."}
      </p>
      {left.length ? (
        <ul className="closeout">
          {left.map((b) => (
            <li key={b.index}>
              <div>
                <span className="t">{fmt12(b.start)}</span> {b.title}
              </div>
              <div className="row3">
                {QUICK.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="chip"
                    disabled={pending}
                    aria-label={`${QUICK_LABEL[s]}: ${b.title}`}
                    onClick={() => set(b.index, b.title, s)}
                  >
                    {QUICK_LABEL[s]}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="note" style={{ marginBottom: 0 }}>
        Finished a task for good? Check it off in <Link href="/tasks">Tasks</Link>.
      </p>
    </section>
  );
}

/** Step number before a section title; the heading text alone names the step. */
const Num = ({ n }: { n: number }) => (
  <span className="stepnum" aria-hidden="true">
    {n}
  </span>
);

function TomorrowPlan({ label, plan }: { label: string; plan: Plan }) {
  return (
    <section aria-label="Tomorrow's plan">
      <h2>{label}</h2>
      {plan.headline ? <p className="headline">{plan.headline}</p> : null}
      {plan.top3.length ? (
        <ol className="top3">
          {plan.top3.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
      ) : null}
      <div className="group">
        <ul className="tl">
          {plan.blocks.map((b, i) => (
            <li key={`${i}-${b.start}`}>
              <div className="t">
                {fmt12(b.start)}
                <small>{fmt12(b.end)}</small>
              </div>
              <div className="rail" />
              <div className="b">
                <div className="ti">{b.title}</div>
                {b.reason ? <div className="re">{b.reason}</div> : null}
              </div>
              <span />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** One question to fill a gap in what the Director knows (asked once, answer or skip). */
function GapCard({
  q,
  toast,
}: {
  q: GapQuestion;
  toast: (msg: string, opts?: { bad?: boolean }) => void;
}) {
  const [answer, setAnswer] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const send = (value: string | null) =>
    start(async () => {
      setErr(null);
      const r = await answerGapAction({ id: q.id, answer: value });
      if (!r.ok) setErr(r.error);
      else toast(value === null ? "Skipped" : "Saved for future plans");
    });
  return (
    <section aria-labelledby="gap-h">
      <h2 id="gap-h">One Question</h2>
      <label className="serif-q" htmlFor="gap-a">
        {q.question}
      </label>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          send(answer);
        }}
      >
        <input
          id="gap-a"
          className="field"
          type={q.answer === "minutes" ? "number" : "text"}
          inputMode={q.answer === "minutes" ? "numeric" : undefined}
          maxLength={300}
          placeholder={q.placeholder}
          value={answer}
          onChange={(e) => setAnswer(e.currentTarget.value)}
        />
        <div className="row2">
          <button className="primary" type="submit" disabled={pending || !answer.trim()}>
            Save Answer
          </button>
          <button className="ghost" type="button" disabled={pending} onClick={() => send(null)}>
            Skip
          </button>
        </div>
        {err ? (
          <p className="error" role="alert">
            {err}
          </p>
        ) : null}
      </form>
    </section>
  );
}

/** One-tap rules learned from the last two weeks. */
function Suggestions({
  items,
  toast,
}: {
  items: ShutdownData["suggestions"];
  toast: (msg: string, opts?: { bad?: boolean }) => void;
}) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const decide = (id: string, accept: boolean) =>
    start(async () => {
      const r = await decideSuggestionAction({ id, accept });
      if (!r.ok) return toast(r.error, { bad: true });
      setHidden((h) => [...h, id]);
      toast(accept ? "Saved as a rule" : "Dismissed");
    });
  const shown = items.filter((s) => !hidden.includes(s.id));
  if (!shown.length) return null;
  return (
    <section aria-labelledby="sugg-h">
      <h2 id="sugg-h">Suggested Rules</h2>
      <p className="note">Learned from your days. Saved rules guide every plan from now on.</p>
      {shown.map((s) => (
        <div key={s.id} className="card stack" style={{ marginTop: 8 }}>
          <p>{s.text}</p>
          <div className="row2">
            <button className="primary" disabled={pending} onClick={() => decide(s.id, true)}>
              Save Rule
            </button>
            <button className="ghost" disabled={pending} onClick={() => decide(s.id, false)}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
