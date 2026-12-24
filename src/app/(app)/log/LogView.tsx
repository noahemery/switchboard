"use client";

import Link from "next/link";
import { useState, useTransition, type CSSProperties } from "react";
import { fmt12 } from "@/core/time";
import type { LogData } from "@/server/log";
import { areaColor, areaLabel } from "@/ui/area";
import { MoonIcon } from "@/ui/icons";
import { PageHeader } from "@/ui/PageHeader";
import { Toasts, useToasts } from "@/ui/Toasts";
import { logEntryAction, removeEntryAction } from "./actions";

const dash = "–";
const hours = (min: number) => `${Math.round(min / 6) / 10}h`;

export function LogView({ data }: { data: LogData }) {
  const { toasts, toast, dismiss } = useToasts();
  const [pending, start] = useTransition();
  const maxMin = Math.max(1, ...data.byArea.map((a) => a.min));

  const remove = (j: number) =>
    start(async () => {
      const r = await removeEntryAction(j);
      if (!r.ok) toast(r.error, { bad: true });
    });

  return (
    <main className="wrap">
      <PageHeader title="Log">
        <Link className="ghost" href="/shutdown">
          <MoonIcon width={18} height={18} />
          Shutdown
        </Link>
      </PageHeader>
      <p className="sub">{data.label}</p>

      <div className="stats">
        <Stat value={data.wakeAt ? fmt12(data.wakeAt) : null} label="Woke up" />
        <Stat value={data.pct == null ? null : `${data.pct}%`} label="Of logged plan done" />
        <Stat value={data.sleepH ? `${data.sleepH}h` : null} label="Sleep" />
      </div>
      {data.bodyLine ? <p className="note">Body: {data.bodyLine}.</p> : null}

      <h2>What You Actually Did Today</h2>
      {data.items.length ? (
        <div className="group">
          <ul className="tl">
            {data.items.map((x, i) => (
              <li key={i} style={{ "--c": areaColor(x.area ?? null, data.areas) } as CSSProperties}>
                <div className="t">{fmt12(x.start)}</div>
                <div className="rail" />
                <div className="b">
                  <div className="ti">
                    {x.title}
                    {x.tag === "partial"
                      ? " (partly)"
                      : x.tag === "unplanned"
                        ? " (unplanned)"
                        : ""}
                  </div>
                  {x.tag !== "wake" && x.end !== x.start ? (
                    <div className="re">until {fmt12(x.end)}</div>
                  ) : null}
                </div>
                {x.tag === "unplanned" && x.entry !== undefined ? (
                  <button
                    className="chk"
                    aria-label={`Remove ${x.title}`}
                    disabled={pending}
                    onClick={() => remove(x.entry!)}
                  >
                    ×
                  </button>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <section className="card empty small">
          <p>Nothing logged yet. Tap the circles on Today, or add anything you did below.</p>
        </section>
      )}

      <h2>Log Something</h2>
      <section className="card">
        <EntryForm
          data={data}
          onError={(m) => toast(m, { bad: true })}
          onDone={() => toast("Logged")}
        />
      </section>

      {data.skipped.length ? (
        <>
          <h2>Skipped</h2>
          <ul className="plain">
            {data.skipped.map((s, i) => (
              <li key={i}>
                {s.title}
                {s.reason ? `: ${s.reason}` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {data.byArea.length ? (
        <>
          <h2>Time By Area</h2>
          <section className="card">
            {data.byArea.map((a) => (
              <div
                key={a.area}
                className="bar"
                style={{ "--c": areaColor(a.area, data.areas) } as CSSProperties}
              >
                <span>{areaLabel(a.area, data.areas)}</span>
                <span className="f" style={{ width: `${Math.round((100 * a.min) / maxMin)}%` }} />
                <span>{hours(a.min)}</span>
              </div>
            ))}
          </section>
        </>
      ) : null}

      <h2>Trends, Last 14 Days</h2>
      <section className="card">
        <p className="note" style={{ marginTop: 0 }}>
          {loggedDays(data)} of the last {data.trends.length} days have something logged.
        </p>
        <h3>Sleep</h3>
        <Bars
          data={data.trends.map((t) => ({ label: t.label, v: t.sleepH }))}
          max={10}
          fmt={(v) => `${v.toFixed(1)}h`}
          color="var(--personal)"
          name="Sleep"
          empty="No sleep data yet. Send it from your Shortcut or paste it on Today."
        />
        <h3>Plan Done</h3>
        <Bars
          data={data.trends.map((t) => ({ label: t.label, v: t.pct }))}
          max={100}
          fmt={(v) => `${v}%`}
          color="var(--accent)"
          name="Plan done"
          empty="Log blocks on Today to see how much of each plan got done."
        />
      </section>

      <h2>Patterns</h2>
      {data.patternDays > 0 && data.patterns.length ? (
        <section className="card">
          <ul className="plain">
            {data.patterns.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="card empty small">
          <p>Patterns show up after a few logged days. Log blocks on Today and run Shutdown.</p>
        </section>
      )}

      <h2>Last 7 Days</h2>
      <div className="card scroll" style={{ padding: "4px 10px" }}>
        <table className="hist">
          <thead>
            <tr>
              <th>Day</th>
              <th>Wake</th>
              <th>Bed</th>
              <th>Sleep</th>
              <th>Energy</th>
              <th>Done</th>
            </tr>
          </thead>
          <tbody>
            {data.week.map((r) => (
              <tr key={r.date}>
                <td>{r.day}</td>
                <td>{r.wake ? fmt12(r.wake) : dash}</td>
                <td>{r.bed ? fmt12(r.bed) : dash}</td>
                <td>{r.sleepH ? `${r.sleepH}h` : dash}</td>
                <td>{r.energy ?? dash}</td>
                <td>{r.pct == null ? dash : `${r.pct}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Toasts items={toasts} onDismiss={dismiss} />
    </main>
  );
}

/** A soft count instead of a streak (docs/research.md, recommendation 15). */
const loggedDays = (data: LogData) =>
  data.trends.filter((t) => t.pct != null || t.sleepH != null).length;

function Stat({ value, label }: { value: string | null; label: string }) {
  return (
    <div className="stat">
      <div className={value ? "n" : "n none"}>{value ?? dash}</div>
      <div className="l">{label}</div>
    </div>
  );
}

/** Unplanned activity (v4 LogEntryForm). */
function EntryForm({
  data,
  onError,
  onDone,
}: {
  data: LogData;
  onError: (msg: string) => void;
  onDone: () => void;
}) {
  const [f, setF] = useState({
    title: "",
    area: data.areas[0]?.key ?? "",
    start: data.entryDefaults.start,
    end: data.entryDefaults.end,
  });
  const [pending, start] = useTransition();
  return (
    <form
      className="stack"
      style={{ gap: 8 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!f.title.trim()) return;
        start(async () => {
          const r = await logEntryAction({
            title: f.title,
            area: f.area || null,
            start: f.start || null,
            end: f.end || null,
          });
          if (!r.ok) return onError(r.error);
          setF((x) => ({ ...x, title: "" }));
          onDone();
        });
      }}
    >
      <div>
        <label className="f" htmlFor="le-title" style={{ marginTop: 0 }}>
          What did you do?
        </label>
        <input
          id="le-title"
          className="field"
          placeholder="e.g. applied to 2 internships"
          maxLength={200}
          value={f.title}
          onChange={(e) => setF({ ...f, title: e.currentTarget.value })}
          required
        />
      </div>
      <select
        className="field"
        aria-label="Area"
        value={f.area}
        onChange={(e) => setF({ ...f, area: e.currentTarget.value })}
      >
        {data.areas.map((a) => (
          <option key={a.key} value={a.key}>
            {a.label}
          </option>
        ))}
      </select>
      <div className="row2">
        <div>
          <label className="f" htmlFor="le-from" style={{ marginTop: 0 }}>
            From
          </label>
          <input
            id="le-from"
            className="field"
            type="time"
            value={f.start}
            onChange={(e) => setF({ ...f, start: e.currentTarget.value })}
          />
        </div>
        <div>
          <label className="f" htmlFor="le-to" style={{ marginTop: 0 }}>
            To
          </label>
          <input
            id="le-to"
            className="field"
            type="time"
            value={f.end}
            onChange={(e) => setF({ ...f, end: e.currentTarget.value })}
          />
        </div>
      </div>
      <button className="primary" type="submit" disabled={pending || !f.title.trim()}>
        Add To Today&apos;s Log
      </button>
    </form>
  );
}

/** Bar chart for 14 days (v4 Bars): empty days show a thin line, the last value is labeled. */
function Bars({
  data,
  max,
  fmt,
  color,
  name,
  empty,
}: {
  data: Array<{ label: string; v: number | null }>;
  max: number;
  fmt: (v: number) => string;
  color: string;
  name: string;
  /** Shown instead of the chart when no day has a value. */
  empty: string;
}) {
  if (data.every((d) => d.v == null)) return <p className="note">{empty}</p>;
  const W = 320;
  const H = 96;
  const n = data.length || 1;
  const bw = W / n;
  const label = `${name}: ${data.map((d) => `${d.label} ${d.v == null ? "no data" : fmt(d.v)}`).join(", ")}`;
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={label}>
      {data.map((d, i) => {
        const bh = d.v == null ? 0 : Math.max(2, (Math.min(d.v, max) / max) * (H - 14));
        return (
          <g key={i}>
            {d.v == null ? (
              <rect
                x={i * bw + bw * 0.2}
                y={H - 2}
                width={bw * 0.6}
                height={2}
                fill="var(--line)"
              />
            ) : (
              <rect
                x={i * bw + bw * 0.2}
                y={H - bh}
                width={bw * 0.6}
                height={bh}
                rx={2}
                fill={color}
              />
            )}
            {i === n - 1 && d.v != null ? (
              <text x={i * bw + bw / 2} y={H - bh - 4} textAnchor="middle">
                {fmt(d.v)}
              </text>
            ) : null}
            <text x={i * bw + bw / 2} y={H + 13} textAnchor="middle">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
