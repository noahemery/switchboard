"use client";

import { useState, useTransition } from "react";
import { PLACE_KINDS } from "@/core/onboarding";
import { WEEKDAYS } from "@/core/types";
import type { PlacesPage, PlaceView } from "@/server/places";
import { Toasts, useToasts } from "@/ui/Toasts";
import { deletePlaceAction, savePlaceAction, saveTravelAction } from "./actions";

const KIND_LABEL: Record<string, string> = {
  home: "Home",
  campus: "Campus",
  work: "Work",
  store: "Store",
  gym: "Gym",
  other: "Other",
};
const DAY_LABEL: Record<string, string> = {
  sun: "Su",
  mon: "Mo",
  tue: "Tu",
  wed: "We",
  thu: "Th",
  fri: "Fr",
  sat: "Sa",
};

const blank: PlaceView = {
  id: "",
  name: "",
  kind: "store",
  address: "",
  tags: [],
  days: [],
  open: "",
  close: "",
  hoursText: "",
};

export function PlacesView({ data }: { data: PlacesPage }) {
  const { toasts, toast, dismiss } = useToasts();
  const [editing, setEditing] = useState<string | null>(null);
  const name = (id: string) => data.places.find((p) => p.id === id)?.name ?? "?";

  return (
    <>
      <p className="note" style={{ marginBottom: 14 }}>
        The Director routes errands with these: opening hours, tags like &ldquo;fuel pumps&rdquo; or
        &ldquo;pharmacy&rdquo;, and rough travel times.
      </p>
      {data.places.map((p) =>
        editing === p.id ? (
          <PlaceForm
            key={p.id}
            place={p}
            onDone={(msg) => {
              setEditing(null);
              if (msg) toast(msg);
            }}
            onError={(m) => toast(m, { bad: true })}
          />
        ) : (
          <section key={p.id} className="card" aria-label={p.name}>
            <div className="top" style={{ minHeight: 0, margin: 0 }}>
              <div style={{ minWidth: 0 }}>
                <div className="label" style={{ fontSize: 16 }}>
                  {p.name}
                </div>
                <div className="note" style={{ margin: 0 }}>
                  {KIND_LABEL[p.kind] ?? p.kind}
                  {p.address ? `. ${p.address}` : ""}
                </div>
              </div>
              <button
                className="ghost"
                aria-label={`Edit ${p.name}`}
                onClick={() => setEditing(p.id)}
              >
                Edit
              </button>
            </div>
            {p.tags.length ? (
              <div className="chips" style={{ marginTop: 10, gap: 6 }}>
                {p.tags.map((t) => (
                  <span key={t} className="tag-pill">
                    {t}
                  </span>
                ))}
              </div>
            ) : null}
            <p className="note" style={{ marginBottom: 0 }}>
              {p.hoursText}
            </p>
          </section>
        ),
      )}
      {editing === "new" ? (
        <PlaceForm
          place={blank}
          onDone={(msg) => {
            setEditing(null);
            if (msg) toast(msg);
          }}
          onError={(m) => toast(m, { bad: true })}
        />
      ) : (
        <button
          className="ghost"
          style={{ marginTop: 12, width: "100%" }}
          onClick={() => setEditing("new")}
        >
          Add A Place
        </button>
      )}

      {data.travel.length ? (
        <section className="card stack" aria-labelledby="travel-h" style={{ marginTop: 14 }}>
          <h2 id="travel-h">Travel Times</h2>
          <p className="note">One way, in minutes. Leave blank when you do not know.</p>
          {data.travel.map((t) => (
            <TravelRow
              key={`${t.a}-${t.b}`}
              a={t.a}
              b={t.b}
              label={`${name(t.a)} to ${name(t.b)}`}
              minutes={t.minutes}
              onError={(m) => toast(m, { bad: true })}
            />
          ))}
        </section>
      ) : null}
      <Toasts items={toasts} onDismiss={dismiss} />
    </>
  );
}

function TravelRow({
  a,
  b,
  label,
  minutes,
  onError,
}: {
  a: string;
  b: string;
  label: string;
  minutes: number | null;
  onError: (m: string) => void;
}) {
  const [v, setV] = useState(minutes === null ? "" : String(minutes));
  const [, start] = useTransition();
  const save = () =>
    start(async () => {
      if (v === (minutes === null ? "" : String(minutes))) return;
      const r = await saveTravelAction({ a, b, minutes: v.trim() === "" ? null : v });
      if (!r.ok) onError(r.error);
    });
  return (
    <div className="row2" style={{ alignItems: "center" }}>
      <span>{label}</span>
      <input
        className="field"
        type="number"
        inputMode="numeric"
        min={1}
        max={240}
        aria-label={`Minutes from ${label}`}
        placeholder="Minutes"
        value={v}
        onChange={(e) => setV(e.currentTarget.value)}
        onBlur={save}
      />
    </div>
  );
}

function PlaceForm({
  place,
  onDone,
  onError,
}: {
  place: PlaceView;
  onDone: (msg?: string) => void;
  onError: (m: string) => void;
}) {
  const [f, setF] = useState({ ...place, tagText: place.tags.join(", ") });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const id = place.id || "new";
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const save = () =>
    start(async () => {
      const r = await savePlaceAction({
        id: place.id || null,
        name: f.name,
        kind: f.kind,
        address: f.address,
        tags: f.tagText,
        days: f.days,
        open: f.open || null,
        close: f.close || null,
      });
      if (!r.ok) return onError(r.error);
      onDone(place.id ? "Place saved" : "Place added");
    });
  const remove = () =>
    start(async () => {
      if (!confirmDelete) return setConfirmDelete(true);
      const r = await deletePlaceAction(place.id);
      if (!r.ok) return onError(r.error);
      onDone("Place deleted");
    });

  return (
    <section className="card stack" aria-label={place.id ? `Edit ${place.name}` : "New place"}>
      <label className="f" htmlFor={`${id}-n`} style={{ margin: 0 }}>
        Name
      </label>
      <input
        id={`${id}-n`}
        className="field"
        maxLength={60}
        value={f.name}
        onChange={(e) => set({ name: e.currentTarget.value })}
      />
      <select
        className="field"
        aria-label="Type"
        value={f.kind}
        onChange={(e) => set({ kind: e.currentTarget.value })}
      >
        {PLACE_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIND_LABEL[k]}
          </option>
        ))}
      </select>
      <input
        className="field"
        aria-label="Address"
        placeholder="Address (optional)"
        maxLength={200}
        value={f.address}
        onChange={(e) => set({ address: e.currentTarget.value })}
      />
      <label className="f" htmlFor={`${id}-t`} style={{ margin: 0 }}>
        Tags, separated by commas
      </label>
      <input
        id={`${id}-t`}
        className="field"
        placeholder="e.g. pharmacy, fuel pumps"
        maxLength={300}
        value={f.tagText}
        onChange={(e) => set({ tagText: e.currentTarget.value })}
      />
      <p className="label" style={{ margin: "4px 0 -4px" }}>
        Open Days
      </p>
      <div className="chips" role="group" aria-label="Open days">
        {WEEKDAYS.map((d) => {
          const on = f.days.includes(d);
          return (
            <button
              key={d}
              type="button"
              className={on ? "chip on" : "chip"}
              aria-pressed={on}
              onClick={() => set({ days: on ? f.days.filter((x) => x !== d) : [...f.days, d] })}
            >
              {DAY_LABEL[d]}
            </button>
          );
        })}
      </div>
      <div className="row2">
        <div>
          <label className="f" htmlFor={`${id}-o`} style={{ marginTop: 0 }}>
            Opens
          </label>
          <input
            id={`${id}-o`}
            className="field"
            type="time"
            value={f.open}
            onChange={(e) => set({ open: e.currentTarget.value })}
          />
        </div>
        <div>
          <label className="f" htmlFor={`${id}-c`} style={{ marginTop: 0 }}>
            Closes
          </label>
          <input
            id={`${id}-c`}
            className="field"
            type="time"
            value={f.close}
            onChange={(e) => set({ close: e.currentTarget.value })}
          />
        </div>
      </div>
      <p className="note">No days picked means no hours saved (treated as always open).</p>
      <div className="row2">
        <button className="primary" disabled={pending || !f.name.trim()} onClick={save}>
          Save Place
        </button>
        <button className="ghost" disabled={pending} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
      {place.id ? (
        <button className="danger" disabled={pending} onClick={remove}>
          {confirmDelete ? "Tap Again To Delete" : "Delete Place"}
        </button>
      ) : null}
    </section>
  );
}
