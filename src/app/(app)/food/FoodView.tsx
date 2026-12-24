"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { FoodPageData, LogEntryView } from "@/server/food";
import { FoodThumb } from "@/ui/FoodThumb";
import { BarcodeIcon, CameraIcon, DumpIcon, FoodIcon, GoalIcon, PlusIcon } from "@/ui/icons";
import { PageHeader } from "@/ui/PageHeader";
import { Toasts, useToasts } from "@/ui/Toasts";
import { editEntryAction, quickLogAction } from "./actions";
import { DayCard, DayNav, WeekCard } from "./DayCard";
import { OffCredit } from "./parts";
import { ScanSheet } from "./ScanSheet";
import { EntrySheet, FoodSheet, MealSheet, type FoodDraft } from "./sheets";
import { SnapSheet } from "./SnapSheet";

type SheetState =
  | { kind: "scan" }
  | { kind: "snap"; file: File | null }
  | { kind: "entry"; id: string }
  | { kind: "food"; id: string | null; draft?: FoodDraft }
  | { kind: "meal"; id: string }
  | null;

export type Toast = ReturnType<typeof useToasts>["toast"];

export function FoodView({ data }: { data: FoodPageData }) {
  const { toasts, toast, dismiss } = useToasts();
  const [sheet, setSheet] = useState<SheetState>(null);
  const [pending, start] = useTransition();
  const close = () => setSheet(null);
  const isToday = data.date === data.today;
  /** Logs go to the day on screen. */
  const logDate = isToday ? null : data.date;

  /** Deletes an entry that was just logged (the toast's Undo). */
  const undo = (id: string, lines: number) =>
    start(async () => {
      const r = await editEntryAction({ id, servings: Array(lines).fill(0) });
      if (!r.ok) toast(r.error, { bad: true });
    });

  const logged = (r: { ok: true; value: LogEntryView }) =>
    toast(`Logged ${r.value.title}`, {
      undo: () => undo(r.value.id, r.value.lines.length),
      replace: true,
    });

  const quick = (type: "food" | "meal", id: string) =>
    start(async () => {
      const r = await quickLogAction({ type, id, date: logDate });
      if (!r.ok) return toast(r.error, { bad: true });
      logged(r);
    });

  return (
    <main className="wrap food">
      <PageHeader title="Food">
        <Link className="icon-btn" href="/settings/food" aria-label="Food goals">
          <GoalIcon />
        </Link>
      </PageHeader>
      <DayNav data={data} />
      <DayCard data={data} toast={toast} />

      <div className="add-row">
        <button type="button" className="add" onClick={() => setSheet({ kind: "scan" })}>
          <BarcodeIcon />
          Scan
        </button>
        <label className="add">
          <CameraIcon />
          Snap
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="visually-hidden"
            aria-label="Snap a photo of your food"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0] ?? null;
              e.currentTarget.value = "";
              if (file) setSheet({ kind: "snap", file });
            }}
          />
        </label>
        <button
          type="button"
          className="add"
          onClick={() => setSheet({ kind: "snap", file: null })}
        >
          <DumpIcon />
          Describe
        </button>
      </div>

      {data.quick.length ? (
        <>
          <h2>Log Again</h2>
          <div className="quick">
            {data.quick.map((q) => (
              <button
                key={`${q.type}-${q.id}`}
                type="button"
                className="qtile"
                disabled={pending}
                aria-label={`Log ${q.name}, ${q.kcal} kcal`}
                onClick={() => quick(q.type, q.id)}
              >
                <FoodThumb image={q.image} name={q.name} size={64} />
                <span className="qn">{q.name}</span>
                <span className="qk">{q.kcal} kcal</span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      <h2>{isToday ? "Today" : "Eaten"}</h2>
      {data.entries.length ? (
        <div className="group">
          {data.entries.map((e) => (
            <button
              key={e.id}
              type="button"
              className="frow"
              onClick={() => setSheet({ kind: "entry", id: e.id })}
            >
              <FoodThumb image={e.image} name={e.title} />
              <span className="fbody">
                <span className="fname">{e.title}</span>
                <span className="fmeta">
                  {fmtTime(e.time)}
                  {e.lines.length > 1 ? ` · ${e.lines.length} items` : ""}
                </span>
              </span>
              <span className="fk">
                {e.totals.kcal}
                <small>{Math.round(e.totals.protein)} g P</small>
              </span>
            </button>
          ))}
        </div>
      ) : !data.foods.length && isToday ? (
        <section className="card howto" aria-labelledby="howto-h">
          <h2 id="howto-h">How Food Works</h2>
          <ol className="steps">
            <li>
              <b>Scan</b> anything with a barcode. No barcode? Snap the nutrition label.
            </li>
            <li>
              <b>Snap</b> or <b>describe</b> a meal. It checks your saved foods first.
            </li>
            <li>
              Save what you eat often. It shows up in Log Again at the times you usually eat it, so
              logging takes one tap.
            </li>
          </ol>
        </section>
      ) : (
        <section className="card empty small">
          <div className="art">
            <FoodIcon />
          </div>
          <p>
            {isToday
              ? "Nothing logged yet. Scan a barcode, snap your plate, or tap something you eat often."
              : "Nothing logged for this day. Anything you add now goes on this day."}
          </p>
        </section>
      )}
      {data.week.days.some((d) => d.kcal > 0) ? <WeekCard data={data} /> : null}

      {data.meals.length ? (
        <>
          <h2>Saved Meals</h2>
          <div className="group">
            {data.meals.map((m) => (
              <button
                key={m.id}
                type="button"
                className="frow"
                onClick={() => setSheet({ kind: "meal", id: m.id })}
              >
                <FoodThumb
                  image={m.image ?? m.lines.find((l) => l.image)?.image ?? null}
                  name={m.name}
                />
                <span className="fbody">
                  <span className="fname">{m.name}</span>
                  <span className="fmeta">{m.lines.map((l) => l.name).join(", ")}</span>
                </span>
                <span className="fk">
                  {m.totals.kcal}
                  <small>{Math.round(m.totals.protein)} g P</small>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div className="section-h">
        <h2>My Foods</h2>
        <button
          type="button"
          className="ghost"
          onClick={() => setSheet({ kind: "food", id: null })}
        >
          <PlusIcon width={18} height={18} />
          Add
        </button>
      </div>
      {data.foods.length ? (
        <div className="group">
          {data.foods.map((f) => (
            <button
              key={f.id}
              type="button"
              className="frow"
              onClick={() => setSheet({ kind: "food", id: f.id })}
            >
              <FoodThumb image={f.image} name={f.name} />
              <span className="fbody">
                <span className="fname">{f.name}</span>
                <span className="fmeta">
                  {[f.brand, f.servingLabel, f.kind].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="fk">
                {f.nutrients.kcal}
                <small>per serving</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="note">Foods you scan or save show up here, ready to log in one tap.</p>
      )}
      <OffCredit />

      {sheet?.kind === "scan" ? (
        <ScanSheet
          data={data}
          logDate={logDate}
          onClose={close}
          onLogged={(r) => {
            close();
            logged(r);
          }}
          onAddByHand={(draft) => setSheet({ kind: "food", id: null, draft })}
          onEdit={(id) => setSheet({ kind: "food", id })}
          toast={toast}
        />
      ) : null}
      {sheet?.kind === "snap" ? (
        <SnapSheet
          file={sheet.file}
          logDate={logDate}
          onClose={close}
          onLogged={(r) => {
            close();
            logged(r);
          }}
          toast={toast}
        />
      ) : null}
      {sheet?.kind === "entry" ? (
        <EntrySheet
          key={sheet.id}
          entry={data.entries.find((e) => e.id === sheet.id)}
          onClose={close}
          toast={toast}
        />
      ) : null}
      {sheet?.kind === "food" ? (
        <FoodSheet
          key={sheet.id ?? "new"}
          food={sheet.id ? data.foods.find((f) => f.id === sheet.id) : undefined}
          foods={data.foods}
          draft={sheet.draft}
          kinds={data.kinds}
          logDate={logDate}
          onClose={close}
          onLogged={logged}
          toast={toast}
        />
      ) : null}
      {sheet?.kind === "meal" ? (
        <MealSheet
          key={sheet.id}
          meal={data.meals.find((m) => m.id === sheet.id)}
          onClose={close}
          onLog={() => {
            close();
            quick("meal", sheet.id);
          }}
          toast={toast}
        />
      ) : null}
      <Toasts items={toasts} onDismiss={dismiss} />
    </main>
  );
}

/** "11:30" to "11:30a". */
export function fmtTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  if (h === undefined || m === undefined) return t;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h < 12 ? "a" : "p"}`;
}
