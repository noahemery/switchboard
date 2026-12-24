"use client";

import Link from "next/link";
import { useEffect, useState, useTransition, type CSSProperties } from "react";
import { dayLabel, fmt12, instantToLocal } from "@/core/time";
import {
  GATE_BODY_STEP,
  GATE_CHECKS,
  OUTCOME_LABEL,
  SKIP_REASONS,
  blockPhases,
  blockProgress,
  gateStep,
  isLoggableKind,
  nowState,
  showGate,
} from "@/core/today";
import type { Block, BlockOutcome, OutcomeStatus, Plan } from "@/core/types";
import type { CaptureView } from "@/server/capture";
import type { TodayData } from "@/server/today";
import { BrainDumpSheet } from "./BrainDump";
import { areaColor, areaLabel } from "@/ui/area";
import { setLogBadge } from "@/ui/badge";
import { CheckIcon, DumpIcon, FoodIcon, MoonIcon, NoteIcon, TodayIcon } from "@/ui/icons";
import { PageHeader } from "@/ui/PageHeader";
import { ReminderPrompt } from "@/ui/ReminderPrompt";
import { Sheet } from "@/ui/Sheet";
import { Toasts, useToasts } from "@/ui/Toasts";
import {
  didntWorkAction,
  gateBodyAction,
  gateCheckAction,
  outcomeAction,
  planAction,
} from "./actions";

type GateResult =
  { ok: true; replanned?: number; replanError?: string } | { ok: false; error: string };
type Toast = ReturnType<typeof useToasts>["toast"];

/** The server's clock, ticking forward in the browser (follows MOCK_NOW in mock mode). */
function useNow(serverMs: number): number {
  const [now, setNow] = useState(serverMs);
  useEffect(() => {
    const offset = serverMs - Date.now();
    const tick = () => setNow(Date.now() + offset);
    // Catch up at once after a refresh or a return from the background (timers pause there).
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 30_000);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [serverMs]);
  return now;
}

const STATUS_CLASS: Record<OutcomeStatus, string> = {
  done: "dn",
  partial: "pt",
  skipped: "sk",
  didnt_work: "dw",
};
const STATUS_ICON: Record<OutcomeStatus, string> = {
  done: "✓",
  partial: "½",
  skipped: "✕",
  didnt_work: "!",
};

export function TodayView({
  data,
  nowMs,
  vapidKey,
}: {
  data: TodayData;
  nowMs: number;
  /** Web push public key, or null when this server has no push set up. */
  vapidKey: string | null;
}) {
  const now = useNow(nowMs);
  const { toasts, toast, dismiss } = useToasts();
  const local = instantToLocal(new Date(now), data.tz);
  const gate = showGate(data.gate, local.time, data.wake);

  return (
    <main className="wrap today">
      {gate ? (
        <Gate data={data} toast={toast} />
      ) : (
        <Day data={data} now={now} vapidKey={vapidKey} toast={toast} />
      )}
      <Toasts items={toasts} onDismiss={dismiss} />
    </main>
  );
}

/* ---------- morning gate ---------- */

function Gate({ data, toast }: { data: TodayData; toast: Toast }) {
  const step = gateStep(data.gate);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [charge, setCharge] = useState(data.body?.charge != null ? String(data.body.charge) : "");

  const act = (fn: () => Promise<GateResult>) =>
    start(async () => {
      setErr(null);
      const r = await fn();
      if (!r.ok) setErr(r.error);
      else if ("replanned" in r && r.replanned)
        toast(
          `Short night or low BioCharge, so the rest of today was replanned (version ${r.replanned}).`,
        );
      else if ("replanError" in r && r.replanError) toast(r.replanError, { bad: true });
    });

  const chargeField = (
    <>
      <label className="f" htmlFor="bcharge">
        BioCharge (0 to 100, optional)
      </label>
      <input
        id="bcharge"
        className="field"
        type="number"
        inputMode="numeric"
        min={0}
        max={100}
        value={charge}
        onChange={(e) => setCharge(e.currentTarget.value)}
      />
    </>
  );

  const header = <PageHeader title="Today" settings={false} />;

  if (step >= GATE_BODY_STEP)
    return (
      <>
        {header}
        <section className="gate body">
          <div className="big small">You&apos;re up. Quick body check.</div>
          {data.bodyLine ? (
            <>
              <p className="note">Already in from your Shortcut today: {data.bodyLine}.</p>
              {chargeField}
              <button
                className="primary"
                disabled={pending}
                onClick={() => act(() => gateBodyAction({ kind: "keep", charge }))}
              >
                See My Day
              </button>
            </>
          ) : (
            <>
              <label className="f" htmlFor="bpaste">
                Body data from your Shortcut
              </label>
              <textarea
                id="bpaste"
                className="field"
                rows={2}
                placeholder="Long-press, then Paste"
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
              />
              {chargeField}
              <button
                className="primary"
                disabled={pending || (!text.trim() && !charge.trim())}
                onClick={() => act(() => gateBodyAction({ kind: "paste", text, charge }))}
              >
                Save And See My Day
              </button>
            </>
          )}
          <button
            className="ghost"
            disabled={pending}
            onClick={() => act(() => gateBodyAction({ kind: "skip" }))}
          >
            Skip Today
          </button>
          {err ? (
            <p className="error" role="alert">
              {err}
            </p>
          ) : null}
        </section>
      </>
    );

  return (
    <>
      {header}
      <section className="gate">
        <div className="big">Good morning. Up first, then the plan.</div>
        {GATE_CHECKS.map((label, i) => (
          <button
            key={label}
            className={step > i ? "step on" : "step"}
            disabled={pending || step !== i}
            aria-pressed={step > i}
            onClick={() => act(() => gateCheckAction(i))}
          >
            <span className="chk" aria-hidden="true">
              {step > i ? <CheckIcon /> : null}
            </span>
            {label}
          </button>
        ))}
        {err ? (
          <p className="error" role="alert">
            {err}
          </p>
        ) : null}
      </section>
    </>
  );
}

/* ---------- the day ---------- */

type SheetState =
  | { kind: "block"; index: number }
  | { kind: "replan" }
  | { kind: "dump"; pending: CaptureView | null }
  | null;

function Day({
  data,
  now,
  vapidKey,
  toast,
}: {
  data: TodayData;
  now: number;
  vapidKey: string | null;
  toast: Toast;
}) {
  const { plan } = data;
  const [sheet, setSheet] = useState<SheetState>(null);
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  const generate = () =>
    start(async () => {
      setErr(null);
      const r = await planAction({ mode: "generate" });
      if (!r.ok) setErr(r.error);
    });

  // Finished task, routine, and errand blocks with nothing logged: the Home Screen badge count.
  const due = plan
    ? blockPhases(plan.blocks, data.date, data.tz, new Date(now)).filter(
        (p, i) => p === "past" && !data.outcomes[String(i)] && isLoggableKind(plan.blocks[i]!),
      ).length
    : 0;
  useEffect(() => setLogBadge(due), [due]);

  const reminder = (
    <ReminderPrompt vapidKey={vapidKey} onDone={(msg, bad) => toast(msg, { bad })} />
  );

  const setOutcome = async (index: number, status: OutcomeStatus | null, reason?: string) => {
    const r = await outcomeAction({ date: data.date, index, status, reason });
    if (!r.ok) toast(r.error, { bad: true });
    return r.ok;
  };

  return (
    <>
      <PageHeader title="Today">
        {plan ? (
          <button className="ghost" disabled={busy} onClick={() => setSheet({ kind: "replan" })}>
            Replan
          </button>
        ) : null}
      </PageHeader>
      <p className="sub">
        {dayLabel(data.date)}
        {data.version ? `. Plan version ${data.version}` : ""}
      </p>
      {err ? (
        <p className="banner" role="alert">
          {err}
        </p>
      ) : null}
      {data.pending.length ? (
        <div className="notice" role="status">
          <span>
            {data.pending.length === 1
              ? `A brain dump${data.pending[0]!.source === "siri" ? " from Siri" : ""} is waiting.`
              : `${data.pending.length} brain dumps are waiting.`}
          </span>
          <button
            className="ghost"
            onClick={() => setSheet({ kind: "dump", pending: data.pending[0]! })}
          >
            Review
          </button>
        </div>
      ) : null}

      {busy ? (
        <section className="card planning" aria-live="polite" aria-busy="true">
          <p className="note" style={{ margin: 0 }}>
            Planning your day...
          </p>
          <div className="skel big" />
          <div className="skel" />
          <div className="skel" style={{ width: "80%" }} />
        </section>
      ) : plan ? (
        <>
          <NowCard
            plan={plan}
            data={data}
            now={now}
            onDone={async (i) => {
              if (await setOutcome(i, "done")) toast("Marked done");
            }}
            onLog={(i) => setSheet({ kind: "block", index: i })}
          />
          {reminder}
          <PlanBody
            plan={plan}
            data={data}
            now={now}
            onLog={(i) => setSheet({ kind: "block", index: i })}
          />
        </>
      ) : (
        <section className="card empty">
          <div className="art">
            <TodayIcon />
          </div>
          <h2>No Plan Yet</h2>
          <p>
            Plan My Day builds one from your calendar, tasks, and history. It takes a few seconds.
          </p>
          <button className="primary" onClick={generate}>
            Plan My Day
          </button>
        </section>
      )}
      {!plan && !busy ? reminder : null}

      <button
        type="button"
        className="fab"
        aria-label="Brain Dump"
        onClick={() => setSheet({ kind: "dump", pending: null })}
      >
        <DumpIcon />
      </button>

      {sheet?.kind === "block" && plan?.blocks[sheet.index] ? (
        <BlockSheet
          block={plan.blocks[sheet.index]!}
          outcome={data.outcomes[String(sheet.index)]}
          onClose={() => setSheet(null)}
          onSet={async (status, reason) => {
            if (await setOutcome(sheet.index, status, reason)) {
              setSheet(null);
              toast(status ? "Logged" : "Cleared");
            }
          }}
          onDidntWork={async (note) => {
            const r = await didntWorkAction({ date: data.date, index: sheet.index, note });
            if (!r.ok) return r.error;
            setSheet(null);
            toast(`Replanned from now. Plan version ${r.version}.`);
            return null;
          }}
        />
      ) : null}
      {sheet?.kind === "dump" ? (
        <BrainDumpSheet
          pending={sheet.pending}
          places={data.places}
          areas={data.areas}
          onClose={() => setSheet(null)}
          toast={toast}
        />
      ) : null}
      {sheet?.kind === "replan" ? (
        <ReplanSheet
          onClose={() => setSheet(null)}
          onReplan={async (note, mode) => {
            const r = await planAction({ mode, note: note || undefined });
            if (!r.ok) return r.error;
            setSheet(null);
            toast(
              mode === "replan"
                ? `Replanned from now. Plan version ${r.version}.`
                : `Rebuilt the whole day. Plan version ${r.version}.`,
            );
            return null;
          }}
        />
      ) : null}
    </>
  );
}

/** "Where you left off" for a work block's area, from Resume Notes. */
function ResumeLine({ data, block, lead }: { data: TodayData; block: Block; lead: string }) {
  const note = block.kind === "task" ? data.resumeNotes[block.area] : undefined;
  if (!note) return null;
  return (
    <div className="resume">
      <NoteIcon />
      <span>
        <b>{lead}</b> {note}
      </span>
    </div>
  );
}

const areaStyle = (area: string, data: TodayData) =>
  ({ "--c": areaColor(area, data.areas) }) as CSSProperties;

function NowCard({
  plan,
  data,
  now,
  onDone,
  onLog,
}: {
  plan: Plan;
  data: TodayData;
  now: number;
  onDone: (i: number) => void;
  onLog: (i: number) => void;
}) {
  const st = nowState(plan.blocks, data.date, data.tz, new Date(now));
  if (st.kind === "current") {
    const b = plan.blocks[st.index]!;
    const n = st.next !== null ? plan.blocks[st.next] : undefined;
    const o = data.outcomes[String(st.index)];
    const pct = Math.round(100 * blockProgress(b, data.date, data.tz, new Date(now)));
    return (
      <section className="now" aria-label="Now" style={areaStyle(b.area, data)}>
        <div className="when">Now, until {fmt12(b.end)}</div>
        <div className="what">{b.title}</div>
        <div className="meter" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="left">
          {st.minsLeft} min left{b.reason ? `. ${b.reason}` : ""}
        </div>
        <ResumeLine data={data} block={b} lead="Where you left off:" />
        <div className="acts">
          {o ? (
            <span className="logged">
              <CheckIcon />
              Logged: {OUTCOME_LABEL[o.status].toLowerCase()}
            </span>
          ) : isLoggableKind(b) ? (
            <button className="primary" onClick={() => onDone(st.index)}>
              <CheckIcon />
              Done
            </button>
          ) : b.kind === "meal" ? (
            <Link className="primary" href="/food">
              <FoodIcon />
              Log Food
            </Link>
          ) : null}
          <button className="ghost" onClick={() => onLog(st.index)}>
            {o ? "Change" : "Log Another Way"}
          </button>
        </div>
        {n ? (
          <div className="next">
            Next at {fmt12(n.start)}: <strong>{n.title}</strong>
          </div>
        ) : null}
      </section>
    );
  }
  if (st.kind === "free") {
    const n = plan.blocks[st.next]!;
    return (
      <section className="now quiet" aria-label="Up next" style={areaStyle(n.area, data)}>
        <div className="when">Free until {fmt12(n.start)}</div>
        <div className="what">{n.title}</div>
        <div className="left">
          Starts in {st.minsUntil} min{n.reason ? `. ${n.reason}` : ""}
        </div>
        <ResumeLine data={data} block={n} lead="Before you start:" />
      </section>
    );
  }
  return (
    <section className="now quiet" aria-label="Day done">
      <div className="when">Day&apos;s done</div>
      <div className="what">Shut down and plan tomorrow.</div>
      <div className="acts">
        <Link className="primary" href="/shutdown">
          <MoonIcon />
          Open Shutdown
        </Link>
      </div>
    </section>
  );
}

function PlanBody({
  plan,
  data,
  now,
  onLog,
}: {
  plan: Plan;
  data: TodayData;
  now: number;
  onLog: (i: number) => void;
}) {
  return (
    <div>
      {plan.headline ? <p className="headline">{plan.headline}</p> : null}
      {plan.top3.length ? (
        <>
          <h2>Top 3</h2>
          <ol className="top3">
            {plan.top3.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ol>
        </>
      ) : null}
      {plan.headsUp.length ? (
        <>
          <h2>Heads Up</h2>
          <div className="callout">
            <ul className="plain">
              {plan.headsUp.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
      <h2>Schedule</h2>
      <Timeline plan={plan} data={data} now={now} onLog={onLog} />
      {plan.learned.length ? (
        <>
          <h2>Adjusted From Your History</h2>
          <ul className="plain note">
            {plan.learned.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </>
      ) : null}
      {data.misses.length ? (
        <>
          <h2>Didn&apos;t Work Earlier</h2>
          <ul className="plain">
            {data.misses.map((m, i) => (
              <li key={i}>
                {fmt12(m.start)} {m.title}
                {m.note ? `: ${m.note}` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {data.readingOn && plan.reading?.text ? (
        <section className="verse">
          <div className="ref">{plan.reading.reference}</div>
          <blockquote>{plan.reading.text}</blockquote>
          <p>{plan.reading.explanation}</p>
        </section>
      ) : null}
    </div>
  );
}

function Timeline({
  plan,
  data,
  now,
  onLog,
}: {
  plan: Plan;
  data: TodayData;
  now: number;
  onLog: (i: number) => void;
}) {
  const phases = blockPhases(plan.blocks, data.date, data.tz, new Date(now));
  // Overlapping calendar events can both be running; tag the first, like the Now card.
  const nowIndex = phases.indexOf("current");
  return (
    <ul className="tl">
      {plan.blocks.map((b, i) => {
        const o = data.outcomes[String(i)];
        const status = o ? STATUS_CLASS[o.status] : "";
        const phase = phases[i];
        // A finished block nobody logged yet gets a dawn ring, so it is easy to catch up.
        const due = !o && phase === "past" && isLoggableKind(b);
        const cls = [status, phase === "current" ? "cur" : phase === "past" ? "past" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <li
            key={`${i}-${b.start}-${b.title}`}
            className={cls || undefined}
            style={areaStyle(b.area, data)}
            aria-current={i === nowIndex ? "time" : undefined}
          >
            <div className="t">
              {fmt12(b.start)}
              <small>{fmt12(b.end)}</small>
            </div>
            <div className="rail" title={areaLabel(b.area, data.areas)} />
            <div className="b">
              <div className="ti">
                {b.title}
                {i === nowIndex ? <span className="tag">Now</span> : null}
              </div>
              {b.reason ? <div className="re">{b.reason}</div> : null}
              {o && o.status !== "done" ? (
                <div className="re">
                  {OUTCOME_LABEL[o.status]}
                  {o.reason ? `: ${o.reason}` : ""}
                </div>
              ) : null}
            </div>
            <button
              className={["chk", status, due ? "due" : ""].filter(Boolean).join(" ")}
              aria-label={`Log how it went: ${b.title}${due ? ", not logged yet" : ""}`}
              onClick={() => onLog(i)}
            >
              {o ? STATUS_ICON[o.status] : ""}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function BlockSheet({
  block,
  outcome,
  onClose,
  onSet,
  onDidntWork,
}: {
  block: Block;
  outcome: BlockOutcome | undefined;
  onClose: () => void;
  onSet: (status: OutcomeStatus | null, reason?: string) => Promise<void>;
  onDidntWork: (note: string) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<"skip" | "didnt" | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const on = (s: OutcomeStatus) => (outcome?.status === s ? "chip on" : "chip");
  const set = (s: OutcomeStatus | null, reason?: string) => start(() => onSet(s, reason));

  return (
    <Sheet title={block.title} onClose={onClose}>
      <p className="note">
        {fmt12(block.start)} to {fmt12(block.end)}
        {block.reason ? `. ${block.reason}` : ""}
      </p>
      <div className="chips" style={{ marginTop: 10 }}>
        <button className={on("done")} disabled={pending} onClick={() => set("done")}>
          Done
        </button>
        <button className={on("partial")} disabled={pending} onClick={() => set("partial")}>
          Partly
        </button>
        <button
          className={mode === "skip" ? "chip on" : on("skipped")}
          disabled={pending}
          onClick={() => setMode("skip")}
        >
          Skipped
        </button>
        <button
          className={mode === "didnt" ? "chip on" : on("didnt_work")}
          disabled={pending}
          onClick={() => setMode("didnt")}
        >
          Didn&apos;t Work
        </button>
        {outcome ? (
          <button className="chip" disabled={pending} onClick={() => set(null)}>
            Clear
          </button>
        ) : null}
      </div>
      {mode === "skip" ? (
        <>
          <p className="note" style={{ marginTop: 12 }}>
            What got in the way?
          </p>
          <div className="chips">
            {SKIP_REASONS.map((r) => (
              <button key={r} className="chip" disabled={pending} onClick={() => set("skipped", r)}>
                {r}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {mode === "didnt" ? (
        <form
          className="stack"
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              setErr(null);
              const msg = await onDidntWork(note);
              if (msg) setErr(msg);
            });
          }}
        >
          <label className="f" htmlFor="dw-note" style={{ margin: 0 }}>
            What happened?
          </label>
          <input
            id="dw-note"
            className="field"
            maxLength={200}
            placeholder="e.g. they were out of stock"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          <button className="primary" type="submit" disabled={pending || !note.trim()}>
            {pending ? "Replanning..." : "Replan From Here"}
          </button>
          {err ? (
            <p className="error" role="alert">
              {err}
            </p>
          ) : null}
        </form>
      ) : null}
    </Sheet>
  );
}

function ReplanSheet({
  onClose,
  onReplan,
}: {
  onClose: () => void;
  onReplan: (note: string, mode: "replan" | "generate") => Promise<string | null>;
}) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [which, setWhich] = useState<"replan" | "generate" | null>(null);
  const [pending, start] = useTransition();
  const go = (mode: "replan" | "generate") =>
    start(async () => {
      setErr(null);
      setWhich(mode);
      const msg = await onReplan(note.trim(), mode);
      if (msg) setErr(msg);
    });
  return (
    <Sheet title="Replan" onClose={onClose}>
      <label className="f" htmlFor="rn">
        What changed? (optional)
      </label>
      <textarea
        id="rn"
        className="field"
        rows={2}
        maxLength={300}
        placeholder="e.g. skipped the gym, class ran long"
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <div className="stack" style={{ marginTop: 12 }}>
        <button className="primary" disabled={pending} onClick={() => go("replan")}>
          {pending && which === "replan" ? "Replanning..." : "Replan From Now"}
        </button>
        <button className="ghost" disabled={pending} onClick={() => go("generate")}>
          {pending && which === "generate" ? "Rebuilding..." : "Rebuild The Whole Day"}
        </button>
      </div>
      {err ? (
        <p className="error" role="alert">
          {err}
        </p>
      ) : null}
    </Sheet>
  );
}
