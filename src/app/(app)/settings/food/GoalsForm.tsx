"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import {
  displayBody,
  nutritionTargets,
  parseProfile,
  profileError,
  type Activity,
  type Goal,
  type NutritionProfile,
  type Sex,
  type Units,
} from "@/core/nutrition";
import { saveGoalsAction } from "@/app/(app)/food/actions";

const GOAL_LABEL: Record<Goal, string> = {
  lose: "Lose Fat",
  recomp: "Recomp",
  maintain: "Maintain",
  gain: "Build",
};
const GOAL_NOTE: Record<Goal, string> = {
  lose: "About 20% under what you burn, with high protein to keep muscle.",
  recomp: "About 10% under what you burn, with high protein: lose fat while you build.",
  maintain: "About what you burn.",
  gain: "About 10% over what you burn, for slow, lean gains.",
};
const ACTIVITY: Array<{ key: Activity; label: string; note: string }> = [
  { key: "desk", label: "Mostly sitting", note: "Desk, class, driving" },
  { key: "some", label: "On my feet some", note: "Walking around campus or work" },
  { key: "lots", label: "On my feet a lot", note: "Retail, nursing, a walking job" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Fields = {
  units: Units;
  sex: Sex;
  birthYear: string;
  heightFt: string;
  heightIn: string;
  heightCm: string;
  weightLb: string;
  weightKg: string;
  goal: Goal;
  activity: Activity;
  trainingDays: number[];
  trainingKcal: string;
  useCustom: boolean;
  customKcal: string;
  customProtein: string;
};

function fieldsFrom(p: NutritionProfile | null): Fields {
  const b = p ? displayBody(p) : null;
  return {
    units: p?.units ?? "us",
    sex: p?.sex ?? "other",
    birthYear: p ? String(p.birthYear) : "",
    heightFt: b ? String(b.heightFt) : "",
    heightIn: b ? String(b.heightIn) : "",
    heightCm: b ? String(b.heightCm) : "",
    weightLb: b ? String(b.weightLb) : "",
    weightKg: b ? String(b.weightKg) : "",
    goal: p?.goal ?? "maintain",
    activity: p?.activity ?? "some",
    trainingDays: p?.trainingDays ?? [],
    trainingKcal: String(p?.trainingKcal ?? 300),
    useCustom: !!p?.custom,
    customKcal: p?.custom ? String(p.custom.kcal) : "",
    customProtein: p?.custom ? String(p.custom.protein) : "",
  };
}

const payload = (f: Fields) => ({
  units: f.units,
  sex: f.sex,
  birthYear: f.birthYear,
  heightFt: f.units === "us" ? f.heightFt : null,
  heightIn: f.units === "us" ? f.heightIn : null,
  heightCm: f.units === "metric" ? f.heightCm : null,
  weightLb: f.units === "us" ? f.weightLb : null,
  weightKg: f.units === "metric" ? f.weightKg : null,
  goal: f.goal,
  activity: f.activity,
  trainingDays: f.trainingDays,
  trainingKcal: f.trainingKcal,
  custom: f.useCustom ? { kcal: f.customKcal, protein: f.customProtein } : null,
});

/** Food goals: body stats, goal, and training days, with the targets they make, live. */
export function GoalsForm({
  initial,
  year,
  steps,
}: {
  initial: NutritionProfile | null;
  year: number;
  steps: number | null;
}) {
  const router = useRouter();
  const id = useId();
  const [f, setF] = useState<Fields>(() => fieldsFrom(initial));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => setF((x) => ({ ...x, [k]: v }));

  const profile = parseProfile(payload(f), year);
  const preview = profile
    ? {
        train: nutritionTargets(profile, { year, weekday: 1, training: true, steps }),
        rest: nutritionTargets(profile, { year, weekday: 0, training: false, steps }),
      }
    : null;

  // Switching units carries the numbers over.
  const switchUnits = (units: Units) => {
    if (units === f.units) return;
    const p = parseProfile({ ...payload(f), birthYear: 2000 }, 2026);
    if (!p) return set("units", units);
    const b = displayBody(p);
    setF((x) => ({
      ...x,
      units,
      heightFt: String(b.heightFt),
      heightIn: String(b.heightIn),
      heightCm: String(b.heightCm),
      weightLb: String(b.weightLb),
      weightKg: String(b.weightKg),
    }));
  };

  const save = () =>
    start(async () => {
      if (!profile) return setError(profileError(payload(f), year));
      setError(null);
      const r = await saveGoalsAction(payload(f));
      if (!r.ok) return setError(r.error);
      router.push("/food");
    });

  const clear = () =>
    start(async () => {
      const r = await saveGoalsAction(null);
      if (!r.ok) return setError(r.error);
      router.push("/food");
    });

  const num = (k: keyof Fields, label: string, opts: { max?: number; step?: string } = {}) => (
    <div>
      <label className="f" htmlFor={`${id}-${k}`}>
        {label}
      </label>
      <input
        id={`${id}-${k}`}
        className="field"
        type="number"
        inputMode={opts.step ? "decimal" : "numeric"}
        min={0}
        max={opts.max}
        step={opts.step ?? "1"}
        value={f[k] as string}
        onChange={(e) => set(k, e.currentTarget.value as never)}
      />
    </div>
  );

  return (
    <>
      <p className="note">
        Your daily calories and protein, worked out from your body, your goal, and how much you
        move. Training days get more. Only you see this.
      </p>

      <section className="card" aria-labelledby={`${id}-body`}>
        <h2 id={`${id}-body`}>About You</h2>
        <div className="seg" role="group" aria-label="Units">
          <button type="button" aria-pressed={f.units === "us"} onClick={() => switchUnits("us")}>
            lb, ft
          </button>
          <button
            type="button"
            aria-pressed={f.units === "metric"}
            onClick={() => switchUnits("metric")}
          >
            kg, cm
          </button>
        </div>
        {f.units === "us" ? (
          <div className="row3">
            {num("heightFt", "Height (ft)", { max: 7 })}
            {num("heightIn", "(in)", { max: 11 })}
            {num("weightLb", "Weight (lb)", { max: 660, step: "0.1" })}
          </div>
        ) : (
          <div className="row2">
            {num("heightCm", "Height (cm)", { max: 230 })}
            {num("weightKg", "Weight (kg)", { max: 300, step: "0.1" })}
          </div>
        )}
        <div className="row2">
          {num("birthYear", "Birth year", { max: year })}
          <div>
            <label className="f" htmlFor={`${id}-sex`}>
              Sex
            </label>
            <select
              id={`${id}-sex`}
              className="field"
              value={f.sex}
              onChange={(e) => set("sex", e.currentTarget.value as Sex)}
            >
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Skip</option>
            </select>
          </div>
        </div>
        <p className="note">Sex and age shift the formula a little. Skip uses an average.</p>
      </section>

      <section className="card" aria-labelledby={`${id}-goal`}>
        <h2 id={`${id}-goal`}>Goal</h2>
        <div className="seg goal-seg" role="group" aria-label="Goal">
          {(Object.keys(GOAL_LABEL) as Goal[]).map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={f.goal === g}
              onClick={() => set("goal", g)}
            >
              {GOAL_LABEL[g]}
            </button>
          ))}
        </div>
        <p className="note">{GOAL_NOTE[f.goal]}</p>
      </section>

      <section className="card" aria-labelledby={`${id}-move`}>
        <h2 id={`${id}-move`}>How You Move</h2>
        <h3 className="label">Training days</h3>
        <div className="daypick" role="group" aria-label="Training days">
          {DAYS.map((d, i) => (
            <button
              key={d}
              type="button"
              aria-pressed={f.trainingDays.includes(i)}
              aria-label={DAY_NAMES[i]}
              onClick={() =>
                set(
                  "trainingDays",
                  f.trainingDays.includes(i)
                    ? f.trainingDays.filter((x) => x !== i)
                    : [...f.trainingDays, i].sort(),
                )
              }
            >
              {d}
            </button>
          ))}
        </div>
        <p className="note">You can flip any day on the Food tab when plans change.</p>
        <div className="row2">
          {num("trainingKcal", "Extra on training days (kcal)", { max: 1500 })}
        </div>
        <h3 className="label">Outside workouts</h3>
        {steps ? (
          <p className="note">
            Using your step count: {steps.toLocaleString()} a day on average this week.
          </p>
        ) : (
          <div className="stack" role="radiogroup" aria-label="Outside workouts">
            {ACTIVITY.map((a) => (
              <label key={a.key} className="check">
                <input
                  type="radio"
                  name={`${id}-activity`}
                  checked={f.activity === a.key}
                  onChange={() => set("activity", a.key)}
                />
                <span>
                  {a.label}
                  <small className="note" style={{ display: "block", margin: 0 }}>
                    {a.note}
                  </small>
                </span>
              </label>
            ))}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby={`${id}-own`}>
        <label className="check">
          <input
            type="checkbox"
            checked={f.useCustom}
            onChange={(e) => set("useCustom", e.currentTarget.checked)}
          />
          <span id={`${id}-own`}>Use my own numbers (from a coach or dietitian)</span>
        </label>
        {f.useCustom ? (
          <div className="row2">
            {num("customKcal", "Calories on a rest day", { max: 6000 })}
            {num("customProtein", "Protein (g)", { max: 400 })}
          </div>
        ) : null}
      </section>

      <section className="card targets-preview" aria-live="polite" aria-label="Your targets">
        {preview ? (
          <>
            <div className="tp-row">
              <span>Training day</span>
              <b>{preview.train.kcal.toLocaleString()} kcal</b>
            </div>
            <div className="tp-row">
              <span>Rest day</span>
              <b>{preview.rest.kcal.toLocaleString()} kcal</b>
            </div>
            <div className="tp-row">
              <span>Macros, rest day</span>
              <b>
                {preview.rest.protein} g, {preview.rest.carbs} g, {preview.rest.fat} g
              </b>
            </div>
            <p className="note">
              Estimates from the Mifflin-St Jeor formula, not medical advice. Adjust if your weight
              moves the wrong way for two weeks.
            </p>
          </>
        ) : (
          <p className="note">
            {f.useCustom && parseProfile({ ...payload(f), custom: null }, year)
              ? profileError(payload(f), year)
              : "Add your height, weight, and birth year to see your targets."}
          </p>
        )}
      </section>

      {error ? (
        <div className="banner" role="alert">
          {error}
        </div>
      ) : null}
      <div className="actionbar">
        <button type="button" className="primary" disabled={pending} onClick={save}>
          {pending ? "Saving" : "Save Goals"}
        </button>
        {initial ? (
          <button type="button" className="linkbtn" disabled={pending} onClick={clear}>
            Turn off targets
          </button>
        ) : null}
      </div>
    </>
  );
}
