"use client";

import { useState, useTransition } from "react";
import type { CaptureItem, CaptureKind } from "@/core/capture";
import { fmt12 } from "@/core/time";
import type { Area } from "@/core/types";
import type { CaptureView } from "@/server/capture";
import { CloseIcon } from "@/ui/icons";
import { Sheet } from "@/ui/Sheet";
import { captureAction, confirmCaptureAction, dismissCaptureAction } from "./actions";

type PlaceOption = { id: string; name: string; kind: string };
type Toast = (msg: string, opts?: { bad?: boolean }) => void;

const KIND_LABEL: Record<CaptureKind, string> = {
  task: "Task",
  commitment: "Event",
  deadline: "Deadline",
};

/**
 * Brain Dump: one box for everything on your mind, then a confirm screen with inline edits,
 * then a replan from now. Also opens straight to the confirm screen for a pending capture
 * (from Siri or onboarding).
 */
export function BrainDumpSheet({
  pending,
  places,
  areas,
  onClose,
  toast,
}: {
  pending: CaptureView | null;
  places: PlaceOption[];
  areas: Area[];
  onClose: () => void;
  toast: Toast;
}) {
  const [capture, setCapture] = useState<CaptureView | null>(pending);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const read = () =>
    start(async () => {
      setErr(null);
      const r = await captureAction({ text });
      if (!r.ok) return setErr(r.error);
      setCapture(r.capture);
    });

  return (
    <Sheet title={capture ? "Check These" : "Brain Dump"} onClose={onClose}>
      {capture ? (
        <Confirm
          capture={capture}
          places={places}
          areas={areas}
          onDone={(msg, bad) => {
            toast(msg, { bad });
            onClose();
          }}
        />
      ) : (
        <div className="stack">
          <p className="note">
            Everything on your mind: errands, plans with times, exams. Type it or use the
            keyboard&apos;s dictation.
          </p>
          <textarea
            className="field"
            aria-label="What is on your mind?"
            rows={5}
            maxLength={4000}
            placeholder="e.g. mail a package at the post office, the library is backup. Chem exam Monday night."
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
          />
          <button className="primary" disabled={busy || !text.trim()} onClick={read}>
            {busy ? "Reading..." : "Read It"}
          </button>
          {err ? (
            <p className="error" role="alert">
              {err}
            </p>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}

function Confirm({
  capture,
  places,
  areas,
  onDone,
}: {
  capture: CaptureView;
  places: PlaceOption[];
  areas: Area[];
  onDone: (msg: string, bad?: boolean) => void;
}) {
  const [items, setItems] = useState<CaptureItem[]>(capture.items);
  const [newPlaces, setNewPlaces] = useState(
    capture.newPlaces.map((name) => ({ name, minutes: "", add: true })),
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const set = (i: number, patch: Partial<CaptureItem>) =>
    setItems((xs) => xs.map((x, j) => (i === j ? { ...x, ...patch } : x)));
  const remove = (i: number) =>
    setItems((xs) =>
      xs
        .filter((_, j) => j !== i)
        .map((x) => ({
          ...x,
          dependsOn:
            x.dependsOn === null || x.dependsOn === i
              ? null
              : x.dependsOn > i
                ? x.dependsOn - 1
                : x.dependsOn,
        })),
    );

  const confirm = () =>
    start(async () => {
      setErr(null);
      const r = await confirmCaptureAction({
        id: capture.id,
        items,
        places: newPlaces
          .filter((p) => p.add)
          .map((p) => ({ name: p.name, minutesFromHome: p.minutes || null })),
      });
      if (!r.ok) return setErr(r.error);
      const s = r.summary;
      const added = [
        s.tasks && `${s.tasks} task${s.tasks === 1 ? "" : "s"}`,
        s.commitments && `${s.commitments} event${s.commitments === 1 ? "" : "s"}`,
        s.deadlines &&
          `${s.deadlines} deadline${s.deadlines === 1 ? "" : "s"} (${s.studyBlocks} study blocks)`,
      ].filter(Boolean);
      if (r.planError) onDone(`Added ${added.join(", ")}. ${r.planError}`, true);
      else onDone(`Added ${added.join(", ")}. Replanned, version ${r.version}.`);
    });

  const dismiss = () =>
    start(async () => {
      const r = await dismissCaptureAction(capture.id);
      if (!r.ok) return setErr(r.error);
      onDone("Brain dump dismissed.");
    });

  const usedNames = new Set(
    items
      .flatMap((i) => [i.place, ...i.fallbacks])
      .filter(Boolean)
      .map((p) => p!.name.toLowerCase()),
  );

  return (
    <div className="stack">
      <p className="note">&ldquo;{capture.rawText}&rdquo;</p>
      {capture.warnings.map((w) => (
        <p key={w} className="note">
          {w}
        </p>
      ))}
      {items.map((it, i) => (
        <ItemCard
          key={i}
          i={i}
          item={it}
          items={items}
          places={places}
          areas={areas}
          onChange={(patch) => set(i, patch)}
          onRemove={() => remove(i)}
        />
      ))}
      {newPlaces.filter((p) => usedNames.has(p.name.toLowerCase())).length ? (
        <section className="card stack" aria-label="New places">
          <h3 className="label">New Places</h3>
          {newPlaces.map((p, j) =>
            usedNames.has(p.name.toLowerCase()) ? (
              <div key={p.name} className="stack" style={{ gap: 6 }}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={p.add}
                    onChange={(e) => {
                      const add = e.currentTarget.checked;
                      setNewPlaces((xs) => xs.map((x, k) => (k === j ? { ...x, add } : x)));
                    }}
                  />
                  <span>Save {p.name} as a place</span>
                </label>
                {p.add ? (
                  <input
                    className="field"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={240}
                    aria-label={`Minutes from home to ${p.name}`}
                    placeholder="Rough minutes from home"
                    value={p.minutes}
                    onChange={(e) => {
                      const minutes = e.currentTarget.value;
                      setNewPlaces((xs) => xs.map((x, k) => (k === j ? { ...x, minutes } : x)));
                    }}
                  />
                ) : null}
              </div>
            ) : null,
          )}
        </section>
      ) : null}
      {err ? (
        <p className="error" role="alert">
          {err}
        </p>
      ) : null}
      <button className="primary" disabled={busy || !items.length} onClick={confirm}>
        {busy ? "Adding..." : "Add And Replan"}
      </button>
      <button className="ghost" disabled={busy} onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
}

function ItemCard({
  i,
  item,
  items,
  places,
  areas,
  onChange,
  onRemove,
}: {
  i: number;
  item: CaptureItem;
  items: CaptureItem[];
  places: PlaceOption[];
  areas: Area[];
  onChange: (patch: Partial<CaptureItem>) => void;
  onRemove: () => void;
}) {
  const id = `ci${i}`;
  const num = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))));
  const placeValue = item.place ? (item.place.placeId ?? `new:${item.place.name}`) : "";
  const setKind = (kind: CaptureKind) =>
    onChange({
      kind,
      ...(kind !== "task" && !item.date ? { date: null } : {}),
      ...(kind !== "task" && item.durationMin === null
        ? { durationMin: 60, durationGuessed: true }
        : {}),
      ...(kind === "deadline" && item.studySessions === null
        ? { studySessions: 3, studyMinutes: 180 }
        : {}),
    });
  return (
    <section className="card stack" aria-label={`Item ${i + 1}: ${item.title}`}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <div className="seg" role="group" aria-label="Kind" style={{ flex: 1, margin: 0 }}>
          {(["task", "commitment", "deadline"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={item.kind === k} onClick={() => setKind(k)}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onRemove}
          aria-label={`Remove ${item.title}`}
          style={{ marginRight: -8 }}
        >
          <CloseIcon />
        </button>
      </div>
      <label className="f" htmlFor={`${id}-t`} style={{ margin: 0 }}>
        Title
      </label>
      <input
        id={`${id}-t`}
        className="field"
        maxLength={120}
        value={item.title}
        onChange={(e) => onChange({ title: e.currentTarget.value })}
      />
      {areas.length ? (
        <select
          className="field"
          aria-label={`Area for ${item.title}`}
          value={item.area ?? ""}
          onChange={(e) => onChange({ area: e.currentTarget.value || null })}
        >
          <option value="">No area</option>
          {areas.map((a) => (
            <option key={a.key} value={a.key}>
              {a.label}
            </option>
          ))}
        </select>
      ) : null}

      {item.kind === "task" ? (
        <>
          <div className="row2">
            <select
              className="field"
              aria-label={`Place for ${item.title}`}
              value={placeValue}
              onChange={(e) => {
                const v = e.currentTarget.value;
                if (!v) return onChange({ place: null });
                if (v.startsWith("new:"))
                  return onChange({ place: { name: v.slice(4), placeId: null } });
                const p = places.find((x) => x.id === v);
                onChange({ place: p ? { name: p.name, placeId: p.id } : null });
              }}
            >
              <option value="">Anywhere</option>
              {item.place && !item.place.placeId ? (
                <option value={`new:${item.place.name}`}>{item.place.name} (new)</option>
              ) : null}
              {places
                .filter((p) => p.kind !== "home")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <input
              className="field"
              type="number"
              inputMode="numeric"
              min={5}
              max={600}
              aria-label={`Minutes for ${item.title}`}
              placeholder="Minutes"
              value={item.estimateMin ?? ""}
              onChange={(e) => onChange({ estimateMin: num(e.currentTarget.value) })}
            />
          </div>
          {item.fallbacks.length ? (
            <p className="note">
              Backup:{" "}
              {item.fallbacks.map((f) => `${f.name}${f.placeId ? "" : " (new)"}`).join(", then ")}{" "}
              <button type="button" className="ghost" onClick={() => onChange({ fallbacks: [] })}>
                Clear
              </button>
            </p>
          ) : null}
          {items.filter((x, j) => j !== i && x.kind === "task").length ? (
            <select
              className="field"
              aria-label={`What ${item.title} comes after`}
              value={item.dependsOn ?? ""}
              onChange={(e) =>
                onChange({
                  dependsOn: e.currentTarget.value === "" ? null : Number(e.currentTarget.value),
                })
              }
            >
              <option value="">Any order</option>
              {items.map((x, j) =>
                j !== i && x.kind === "task" ? (
                  <option key={j} value={j}>
                    After {x.title}
                  </option>
                ) : null,
              )}
            </select>
          ) : null}
        </>
      ) : (
        <>
          <div className="row2">
            <input
              className="field"
              type="date"
              aria-label={`Date for ${item.title}`}
              value={item.date ?? ""}
              onChange={(e) => onChange({ date: e.currentTarget.value || null })}
            />
            <input
              className="field"
              type="time"
              aria-label={`Start for ${item.title}`}
              value={item.start ?? ""}
              onChange={(e) => onChange({ start: e.currentTarget.value || null })}
            />
          </div>
          <label className="f" htmlFor={`${id}-d`} style={{ margin: 0 }}>
            How long (minutes){item.durationGuessed ? ", a guess" : ""}
          </label>
          <input
            id={`${id}-d`}
            className="field"
            type="number"
            inputMode="numeric"
            min={5}
            max={720}
            value={item.durationMin ?? ""}
            onChange={(e) => onChange({ durationMin: num(e.currentTarget.value) })}
          />
          {item.kind === "deadline" ? (
            <div className="row2">
              <div>
                <label className="f" htmlFor={`${id}-s`}>
                  Study blocks
                </label>
                <input
                  id={`${id}-s`}
                  className="field"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={7}
                  value={item.studySessions ?? ""}
                  onChange={(e) => onChange({ studySessions: num(e.currentTarget.value) })}
                />
              </div>
              <div>
                <label className="f" htmlFor={`${id}-m`}>
                  Total study min
                </label>
                <input
                  id={`${id}-m`}
                  className="field"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={1200}
                  value={item.studyMinutes ?? ""}
                  onChange={(e) => onChange({ studyMinutes: num(e.currentTarget.value) })}
                />
              </div>
            </div>
          ) : null}
          {item.start && item.durationMin ? (
            <p className="note">
              Planned like a calendar event from {fmt12(item.start)}
              {item.kind === "deadline" ? ", with study blocks on the days before" : ""}.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
