"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";
import { DRIVE_OPTIONS, MAX_PLACES, PLACE_KINDS, PRESET_AREAS } from "@/core/onboarding";
import type { DriveLevel } from "@/core/types";
import type { OnboardingView } from "@/server/onboarding";
import { ImportV4 } from "@/ui/ImportV4";
import { PageHeader } from "@/ui/PageHeader";
import { finishOnboardingAction } from "./actions";

interface CalendarChoice {
  id: string;
  name: string;
  primary: boolean;
  color: string | null;
}

interface PlaceDraft {
  name: string;
  kind: string;
  minutes: string;
}

const noSubscribe = () => () => {};
function browserTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const STEPS = ["Calendar And Times", "Areas", "Places", "Drive", "Brain Dump"] as const;
/** Suggestions for the time zone field; any IANA name can still be typed. */
const COMMON_TZ = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Australia/Sydney",
  "UTC",
];
const KIND_LABEL: Record<string, string> = {
  campus: "Campus",
  work: "Work",
  store: "Store",
  gym: "Gym",
  other: "Other",
};

export function OnboardingForm({
  view,
  calendars,
  selected,
  calendarError,
}: {
  view: OnboardingView;
  calendars: CalendarChoice[];
  selected: string[];
  calendarError: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  // The browser knows the timezone; use it unless one was saved or the user typed one.
  const detectedTz = useSyncExternalStore(noSubscribe, browserTz, () => "UTC");
  const [tzEdit, setTz] = useState<string | null>(null);
  const tz = tzEdit ?? view.tz ?? detectedTz;
  const [cals, setCals] = useState<string[]>(selected);
  const [wake, setWake] = useState(view.wake);
  const [bed, setBed] = useState(view.bedTarget);
  const [dayEnd, setDayEnd] = useState(view.dayEnd);
  const [areas, setAreas] = useState<string[]>(
    view.areas.length ? view.areas.map((a) => a.label) : [],
  );
  const [custom, setCustom] = useState("");
  const [home, setHome] = useState(view.homeName);
  const [places, setPlaces] = useState<PlaceDraft[]>(() => {
    const p = view.places.map((x) => ({
      name: x.name,
      kind: x.kind,
      minutes: x.minutesFromHome != null ? String(x.minutesFromHome) : "",
    }));
    while (p.length < 2) p.push({ name: "", kind: p.length ? "work" : "campus", minutes: "" });
    return p;
  });
  const [drive, setDrive] = useState<DriveLevel>(view.drive);
  const [dump, setDump] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggleArea = (label: string) =>
    setAreas((a) =>
      a.some((x) => x.toLowerCase() === label.toLowerCase())
        ? a.filter((x) => x.toLowerCase() !== label.toLowerCase())
        : [...a, label],
    );
  const addCustom = () => {
    const l = custom.replace(/\s+/g, " ").trim();
    if (l && !areas.some((x) => x.toLowerCase() === l.toLowerCase())) setAreas([...areas, l]);
    setCustom("");
  };
  const setPlace = (i: number, patch: Partial<PlaceDraft>) =>
    setPlaces((p) => p.map((x, j) => (i === j ? { ...x, ...patch } : x)));

  const finish = () =>
    start(async () => {
      setErr(null);
      const r = await finishOnboardingAction({
        tz,
        calendarIds: cals,
        wake,
        bedTarget: bed,
        dayEnd,
        areas,
        homeName: home,
        places: places
          .filter((p) => p.name.trim())
          .map((p) => ({ name: p.name, kind: p.kind, minutesFromHome: p.minutes })),
        drive,
        brainDump: dump,
      });
      if (!r.ok) return setErr(r.error);
      router.push("/today");
      router.refresh();
    });

  const last = step === STEPS.length - 1;
  const customAreas = areas.filter(
    (a) => !PRESET_AREAS.some((p) => p.label.toLowerCase() === a.toLowerCase()),
  );

  return (
    <main className="wrap flow-page">
      <PageHeader
        title={view.done ? "Setup" : "Get Started"}
        settings={false}
        back={view.done ? { href: "/settings", label: "Settings" } : undefined}
      />
      <div className="progress" aria-hidden="true">
        {STEPS.map((x, i) => (
          <span key={x} className={i <= step ? "on" : undefined} />
        ))}
      </div>
      <p className="note" style={{ marginBottom: 14 }}>
        Step {step + 1} of {STEPS.length}: {STEPS[step]}. Skip anything; you can change it all later
        in Settings.
      </p>

      {step === 0 ? (
        <section className="card stack" aria-labelledby="s0">
          <h2 id="s0">Calendar And Times</h2>
          {calendarError ? <p className="error">{calendarError}</p> : null}
          {calendars.length ? (
            <div>
              <p className="label">Calendars To Plan Around</p>
              {calendars.map((c) => (
                <label key={c.id} className="check">
                  <input
                    type="checkbox"
                    checked={cals.includes(c.id)}
                    onChange={(e) =>
                      setCals((s) =>
                        e.currentTarget.checked ? [...s, c.id] : s.filter((x) => x !== c.id),
                      )
                    }
                  />
                  <span className="swatch" style={{ background: c.color ?? "var(--other)" }} />
                  <span>
                    {c.name}
                    {c.primary ? <span className="note"> (primary)</span> : null}
                  </span>
                </label>
              ))}
            </div>
          ) : null}
          <div className="row2">
            <div>
              <label className="f" htmlFor="ob-wake">
                Wake Up
              </label>
              <input
                id="ob-wake"
                className="field"
                type="time"
                value={wake}
                onChange={(e) => setWake(e.currentTarget.value)}
              />
            </div>
            <div>
              <label className="f" htmlFor="ob-bed">
                Lights Out
              </label>
              <input
                id="ob-bed"
                className="field"
                type="time"
                value={bed}
                onChange={(e) => setBed(e.currentTarget.value)}
              />
            </div>
          </div>
          <div className="row2">
            <div>
              <label className="f" htmlFor="ob-end">
                Day Ends
              </label>
              <input
                id="ob-end"
                className="field"
                type="time"
                value={dayEnd}
                onChange={(e) => setDayEnd(e.currentTarget.value)}
              />
            </div>
          </div>
          <p className="note">Day Ends is when planned work stops so you can wind down.</p>
          <div>
            <label className="f" htmlFor="ob-tz" style={{ marginTop: 0 }}>
              Time Zone
            </label>
            <input
              id="ob-tz"
              className="field"
              list="ob-tz-list"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={tz}
              onChange={(e) => setTz(e.currentTarget.value)}
            />
            <datalist id="ob-tz-list">
              {COMMON_TZ.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <p className="note">
              Filled in from this device. Change it if you plan for another place.
            </p>
          </div>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="card stack" aria-labelledby="s1">
          <h2 id="s1">Areas</h2>
          <p className="note">The parts of your life the Director balances. Pick or add a few.</p>
          <div className="chips">
            {[...PRESET_AREAS.map((a) => a.label), ...customAreas].map((label) => {
              const on = areas.some((x) => x.toLowerCase() === label.toLowerCase());
              return (
                <button
                  key={label}
                  type="button"
                  className={on ? "chip on" : "chip"}
                  aria-pressed={on}
                  onClick={() => toggleArea(label)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <form
            className="row2"
            onSubmit={(e) => {
              e.preventDefault();
              addCustom();
            }}
          >
            <input
              className="field"
              aria-label="Add your own area"
              placeholder="Add your own, like Robotics Club"
              maxLength={40}
              value={custom}
              onChange={(e) => setCustom(e.currentTarget.value)}
            />
            <button className="ghost" type="submit" disabled={!custom.trim()}>
              Add Area
            </button>
          </form>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="card stack" aria-labelledby="s2">
          <h2 id="s2">Places</h2>
          <p className="note">
            Home and two or three places you go often, with rough minutes from home. The Director
            uses these for travel time.
          </p>
          <label className="f" htmlFor="ob-home">
            Home
          </label>
          <input
            id="ob-home"
            className="field"
            placeholder="e.g. Apartment"
            maxLength={60}
            value={home}
            onChange={(e) => setHome(e.currentTarget.value)}
          />
          {places.map((p, i) => (
            <div key={i} className="stack" style={{ gap: 6 }}>
              <label className="f" htmlFor={`ob-p${i}`}>
                Place {i + 1}
              </label>
              <input
                id={`ob-p${i}`}
                className="field"
                placeholder={i === 0 ? "e.g. Campus" : "e.g. Work"}
                maxLength={60}
                value={p.name}
                onChange={(e) => setPlace(i, { name: e.currentTarget.value })}
              />
              <div className="row2">
                <select
                  className="field"
                  aria-label={`Place ${i + 1} type`}
                  value={p.kind}
                  onChange={(e) => setPlace(i, { kind: e.currentTarget.value })}
                >
                  {PLACE_KINDS.filter((k) => k !== "home").map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
                <input
                  className="field"
                  aria-label={`Minutes from home to place ${i + 1}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={240}
                  placeholder="Minutes away"
                  value={p.minutes}
                  onChange={(e) => setPlace(i, { minutes: e.currentTarget.value })}
                />
              </div>
            </div>
          ))}
          {places.length < MAX_PLACES ? (
            <button
              type="button"
              className="ghost"
              onClick={() => setPlaces([...places, { name: "", kind: "other", minutes: "" }])}
            >
              Add Another Place
            </button>
          ) : null}
        </section>
      ) : null}

      {step === 3 ? (
        <section className="card stack" aria-labelledby="s3">
          <h2 id="s3">Drive</h2>
          <p className="note">How tightly should the Director pack your day?</p>
          {DRIVE_OPTIONS.map((d) => (
            <label key={d.value} className="check">
              <input
                type="radio"
                name="drive"
                value={d.value}
                checked={drive === d.value}
                onChange={() => setDrive(d.value)}
              />
              <span>
                <strong>{d.label}</strong>
                <span className="note" style={{ display: "block", margin: 0 }}>
                  {d.blurb}
                </span>
              </span>
            </label>
          ))}
        </section>
      ) : null}

      {step === 4 ? (
        <section className="card stack" aria-labelledby="s4">
          <h2 id="s4">Brain Dump</h2>
          <p className="note">
            Optional. Everything on your mind: errands, plans with times, exams. You will check it
            on Today before anything is added.
          </p>
          <textarea
            className="field"
            aria-label="Brain dump"
            rows={6}
            maxLength={4000}
            placeholder={"Finish the lab report\nEmail my advisor\nBuy printer paper"}
            value={dump}
            onChange={(e) => setDump(e.currentTarget.value)}
          />
        </section>
      ) : null}

      {step === 0 && !view.done ? (
        <section className="card stack" aria-labelledby="import-h" style={{ marginTop: 16 }}>
          <h2 id="import-h">Coming From Switchboard v4?</h2>
          <p className="note">Import your v4 export to bring your rules, tasks, and history.</p>
          <ImportV4 onDone={() => router.push("/today")} />
        </section>
      ) : null}

      <div className="actionbar">
        {err ? (
          <p className="error" role="alert">
            {err}
          </p>
        ) : null}
        <div className="row2">
          <button
            type="button"
            className="ghost"
            disabled={step === 0 || pending}
            onClick={() => setStep(step - 1)}
          >
            Back
          </button>
          {last ? (
            <button type="button" className="primary" disabled={pending} onClick={finish}>
              {pending ? "Saving..." : "Finish Setup"}
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => setStep(step + 1)}>
              Next
            </button>
          )}
        </div>
        {!last ? (
          <button type="button" className="linkbtn" disabled={pending} onClick={finish}>
            {view.done ? "Save And Finish" : "Finish With Defaults"}
          </button>
        ) : null}
      </div>
    </main>
  );
}
