"use client";

import { useState, useTransition } from "react";
import {
  currentOfKind,
  rescaleLine,
  sumNutrients,
  type FoodItem,
  type Nutrients,
} from "@/core/food";
import type { LogEntryView, MealView } from "@/server/food";
import { FoodThumb } from "@/ui/FoodThumb";
import { CameraIcon, LabelIcon } from "@/ui/icons";
import { base64Of, shrinkPhoto, thumbnail } from "@/ui/photo";
import { Sheet } from "@/ui/Sheet";
import {
  deleteFoodAction,
  deleteMealAction,
  editEntryAction,
  logEntryAction,
  makeFoodCurrentAction,
  readLabelAction,
  saveFoodAction,
  saveMealAction,
} from "./actions";
import type { Toast } from "./FoodView";
import { fromFields, KindField, Macros, NutrientFields, Stepper, toFields } from "./parts";

/** Starting values for a new food, from a scan the product database could not fill in. */
export interface FoodDraft {
  name?: string;
  brand?: string | null;
  barcode?: string;
  image?: string | null;
  servingLabel?: string;
  nutrients?: Nutrients | null;
}

/** Two taps to delete, so a stray tap never loses data (no browser confirm dialogs). */
function useConfirm() {
  const [armed, setArmed] = useState(false);
  return {
    armed,
    ask: (run: () => void) => (armed ? run() : setArmed(true)),
  };
}

const Gone = ({ what, onClose }: { what: string; onClose: () => void }) => (
  <Sheet title={what} onClose={onClose}>
    <p className="note">This was removed.</p>
  </Sheet>
);

/* ---------- a logged entry ---------- */

export function EntrySheet({
  entry,
  onClose,
  toast,
}: {
  entry: LogEntryView | undefined;
  onClose: () => void;
  toast: Toast;
}) {
  const [servings, setServings] = useState(() => entry?.lines.map((l) => l.servings) ?? []);
  const [mealName, setMealName] = useState<string | null>(null);
  const [time, setTime] = useState(entry?.time ?? "");
  const [pending, start] = useTransition();
  const del = useConfirm();
  if (!entry) return <Gone what="Entry" onClose={onClose} />;

  const lines = entry.lines.map((l, i) => rescaleLine(l, servings[i] || l.servings));
  const kept = lines.filter((_, i) => (servings[i] ?? 0) > 0);
  const total = sumNutrients(kept.map((l) => l.nutrients));
  const timeOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const changed =
    servings.some((s, i) => s !== entry.lines[i]?.servings) || (timeOk && time !== entry.time);

  const save = (next: number[], done: string) =>
    start(async () => {
      const r = await editEntryAction({
        id: entry.id,
        servings: next,
        time: timeOk ? time : null,
      });
      if (!r.ok) return toast(r.error, { bad: true });
      toast(done);
      onClose();
    });

  const saveMeal = () =>
    start(async () => {
      const r = await saveMealAction({ entryId: entry.id, name: mealName?.trim() || entry.title });
      if (!r.ok) return toast(r.error, { bad: true });
      toast(`Saved ${r.value.name} to your meals`);
      onClose();
    });

  return (
    <Sheet title={entry.title} onClose={onClose}>
      <div className="time-row">
        <label className="f" htmlFor="entry-time">
          Eaten at
        </label>
        <input
          id="entry-time"
          className="field"
          type="time"
          value={time}
          onChange={(e) => setTime(e.currentTarget.value)}
        />
      </div>
      <div className="group">
        {lines.map((l, i) => (
          <div key={i} className={(servings[i] ?? 0) > 0 ? "eline" : "eline off"}>
            <div className="etop">
              <FoodThumb image={l.image} name={l.name} size={36} />
              <span className="ename">{l.name}</span>
            </div>
            <div className="portion">
              <Stepper
                value={servings[i] ?? 0}
                min={0}
                label={l.name}
                onChange={(v) => setServings((s) => s.map((x, j) => (j === i ? v : x)))}
              />
              <span className="pl">× {l.servingLabel}</span>
            </div>
            {(servings[i] ?? 0) > 0 ? (
              <Macros n={l.nutrients} full />
            ) : (
              <span className="note">Removed</span>
            )}
          </div>
        ))}
      </div>
      <div className="est-total">
        <b>Total</b> <Macros n={total} full />
      </div>
      <div className="stack" style={{ marginTop: 14 }}>
        <button
          type="button"
          className="primary"
          disabled={pending || !changed}
          onClick={() => save(servings, kept.length ? "Saved" : "Deleted")}
        >
          {kept.length || !changed ? "Save" : "Delete Entry"}
        </button>
        {entry.source !== "meal" && mealName === null ? (
          <button type="button" className="ghost" onClick={() => setMealName(entry.title)}>
            Save As A Meal
          </button>
        ) : null}
        {mealName !== null ? (
          <div className="card">
            <label className="f" htmlFor="meal-name" style={{ marginTop: 0 }}>
              Meal name
            </label>
            <div className="inline">
              <input
                id="meal-name"
                className="field"
                maxLength={60}
                autoFocus
                value={mealName}
                onChange={(e) => setMealName(e.currentTarget.value)}
              />
              <button type="button" className="ghost" disabled={pending} onClick={saveMeal}>
                Save
              </button>
            </div>
            <p className="note">It shows up in Log Again, ready for one tap.</p>
          </div>
        ) : null}
        <button
          type="button"
          className="danger"
          disabled={pending}
          onClick={() =>
            del.ask(() =>
              save(
                entry.lines.map(() => 0),
                "Deleted",
              ),
            )
          }
        >
          {del.armed ? "Tap Again To Delete" : "Delete Entry"}
        </button>
      </div>
    </Sheet>
  );
}

/* ---------- one of the user's foods ---------- */

export function FoodSheet({
  food,
  foods,
  draft,
  kinds,
  logDate,
  onClose,
  onLogged,
  toast,
}: {
  food: FoodItem | undefined;
  foods: FoodItem[];
  draft?: FoodDraft;
  kinds: string[];
  logDate: string | null;
  onClose: () => void;
  onLogged: (r: { ok: true; value: LogEntryView }) => void;
  toast: Toast;
}) {
  const base: FoodDraft = food ?? draft ?? {};
  const [name, setName] = useState(base.name ?? "");
  const [brand, setBrand] = useState(base.brand ?? "");
  const [image, setImage] = useState<string | null>(base.image ?? null);
  const [serving, setServing] = useState(base.servingLabel ?? "");
  const [facts, setFacts] = useState(toFields(food?.nutrients ?? draft?.nutrients ?? null));
  const [kind, setKind] = useState(food?.kind ?? "");
  const [servings, setServings] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [reading, startReading] = useTransition();
  const del = useConfirm();
  const barcode = draft?.barcode ?? null;

  /** Fills the form from a photo of the Nutrition Facts panel; the user checks and saves. */
  const readFrom = (file: File) =>
    startReading(async () => {
      setError(null);
      try {
        // Server actions take about 1 MB, so a busy photo gets a second, smaller pass.
        let url = await shrinkPhoto(file, 1400, 0.8);
        if (base64Of(url).length > 880_000) url = await shrinkPhoto(file, 1000, 0.65);
        const r = await readLabelAction({ mediaType: "image/jpeg", data: base64Of(url) });
        if (!r.ok) return setError(r.error);
        const l = r.value;
        if (!name.trim() && l.name) setName(l.name);
        if (!brand.trim() && l.brand) setBrand(l.brand);
        setServing(l.servingLabel);
        setFacts(toFields(l.nutrients));
        toast("Filled in from the label. Check the numbers, then save.");
      } catch (err) {
        setError((err as Error).message);
      }
    });
  const current = food?.kind ? currentOfKind(food, foods) : null;

  const save = (andLog = false) => {
    const nutrients = fromFields(facts);
    if (!name.trim()) return setError("Give the food a name.");
    if (!nutrients) return setError("Add the calories for one serving.");
    setError(null);
    start(async () => {
      const r = await saveFoodAction({
        id: food?.id ?? null,
        name,
        brand: brand || null,
        barcode: food ? undefined : barcode,
        image,
        servingLabel: serving || "1 serving",
        nutrients,
        kind: kind || null,
      });
      if (!r.ok) return setError(r.error);
      if (andLog) {
        const l = await logEntryAction({
          lines: [{ foodId: r.value.id, servings: 1 }],
          source: barcode ? "barcode" : "manual",
          date: logDate,
        });
        if (!l.ok) return setError(l.error);
        onClose();
        return onLogged(l);
      }
      toast(food ? "Saved" : `Added ${r.value.name}`);
      onClose();
    });
  };

  const logIt = () =>
    food &&
    start(async () => {
      const r = await logEntryAction({
        lines: [{ foodId: food.id, servings }],
        source: "food",
        date: logDate,
      });
      if (!r.ok) return toast(r.error, { bad: true });
      onClose();
      onLogged(r);
    });

  const useNow = () =>
    food &&
    start(async () => {
      const r = await makeFoodCurrentAction(food.id);
      if (!r.ok) return toast(r.error, { bad: true });
      toast(`Meals with ${food.kind?.toLowerCase()} now use ${food.name}`);
      onClose();
    });

  const remove = () =>
    food &&
    start(async () => {
      const r = await deleteFoodAction(food.id);
      if (!r.ok) return toast(r.error, { bad: true });
      toast(`Deleted ${food.name}`);
      onClose();
    });

  return (
    <Sheet title={food ? food.name : "Add A Food"} onClose={onClose}>
      {food ? (
        <div className="card logbox">
          <div className="portion">
            <Stepper value={servings} onChange={setServings} label={food.name} />
            <span className="pl">× {food.servingLabel}</span>
          </div>
          <Macros
            n={{
              kcal: food.nutrients.kcal * servings,
              protein: food.nutrients.protein * servings,
              carbs: food.nutrients.carbs * servings,
              fat: food.nutrients.fat * servings,
            }}
            full
          />
          <button
            type="button"
            className="primary"
            style={{ marginTop: 12 }}
            disabled={pending}
            onClick={logIt}
          >
            Log It
          </button>
          {current && current.id !== food.id ? (
            <button
              type="button"
              className="ghost"
              style={{ marginTop: 8, width: "100%" }}
              disabled={pending}
              onClick={useNow}
            >
              Use This Instead Of {current.name}
            </button>
          ) : null}
        </div>
      ) : draft?.barcode ? (
        <p className="note">Barcode {draft.barcode}. Snap the nutrition label to fill this in.</p>
      ) : null}

      <label
        className={!food && !facts.kcal ? "primary label-btn" : "ghost label-btn"}
        aria-busy={reading}
      >
        <LabelIcon width={20} height={20} />
        {reading ? "Reading The Label" : "Read The Nutrition Label"}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="visually-hidden"
          disabled={reading}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) readFrom(file);
          }}
        />
      </label>

      <div className="photo-row">
        <FoodThumb image={image} name={name || "?"} size={72} />
        <label className="ghost">
          <CameraIcon width={18} height={18} />
          {image ? "Change Photo" : "Add Photo"}
          <input
            type="file"
            accept="image/*"
            className="visually-hidden"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file)
                thumbnail(file)
                  .then(setImage)
                  .catch((err: Error) => setError(err.message));
            }}
          />
        </label>
        {image ? (
          <button type="button" className="linkbtn" onClick={() => setImage(null)}>
            Remove
          </button>
        ) : null}
      </div>

      <label className="f" htmlFor="food-name">
        Name
      </label>
      <input
        id="food-name"
        className="field"
        maxLength={80}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <div className="row2">
        <div>
          <label className="f" htmlFor="food-brand">
            Brand (optional)
          </label>
          <input
            id="food-brand"
            className="field"
            maxLength={60}
            value={brand}
            onChange={(e) => setBrand(e.currentTarget.value)}
          />
        </div>
        <div>
          <label className="f" htmlFor="food-serving">
            One serving is
          </label>
          <input
            id="food-serving"
            className="field"
            maxLength={60}
            placeholder="1 cup, 4 oz, 2 eggs"
            value={serving}
            onChange={(e) => setServing(e.currentTarget.value)}
          />
        </div>
      </div>
      <h3 className="label">Per Serving</h3>
      <NutrientFields value={facts} onChange={setFacts} idPrefix="food" />
      <KindField value={kind} onChange={setKind} kinds={kinds} id="food-kind" />
      {error ? (
        <div className="banner" role="alert">
          {error}
        </div>
      ) : null}
      <div className="stack" style={{ marginTop: 14 }}>
        {food ? null : (
          <button type="button" className="primary" disabled={pending} onClick={() => save(true)}>
            Add And Log 1 Serving
          </button>
        )}
        <button type="button" className="ghost" disabled={pending} onClick={() => save()}>
          {food ? "Save Changes" : "Just Add It"}
        </button>
        {food ? (
          <button
            type="button"
            className="danger"
            disabled={pending}
            onClick={() => del.ask(remove)}
          >
            {del.armed ? "Tap Again To Delete" : "Delete Food"}
          </button>
        ) : null}
      </div>
    </Sheet>
  );
}

/* ---------- a saved meal ---------- */

export function MealSheet({
  meal,
  onClose,
  onLog,
  toast,
}: {
  meal: MealView | undefined;
  onClose: () => void;
  onLog: () => void;
  toast: Toast;
}) {
  const [pending, start] = useTransition();
  const del = useConfirm();
  if (!meal) return <Gone what="Meal" onClose={onClose} />;

  const remove = () =>
    start(async () => {
      const r = await deleteMealAction(meal.id);
      if (!r.ok) return toast(r.error, { bad: true });
      toast(`Deleted ${meal.name}`);
      onClose();
    });

  return (
    <Sheet title={meal.name} onClose={onClose}>
      <p className="note">Logs with what you use now, so a new buy of the same kind swaps in.</p>
      <div className="group">
        {meal.lines.map((l, i) => (
          <div key={i} className="eline">
            <div className="etop">
              <FoodThumb image={l.image} name={l.name} size={36} />
              <span className="ename">{l.name}</span>
            </div>
            <span className="pl">
              {l.servings} × {l.servingLabel}
            </span>
            <Macros n={l.nutrients} />
          </div>
        ))}
      </div>
      <div className="est-total">
        <b>Total</b> <Macros n={meal.totals} full />
      </div>
      <div className="stack" style={{ marginTop: 14 }}>
        <button
          type="button"
          className="primary"
          disabled={pending || !meal.lines.length}
          onClick={onLog}
        >
          Log It
        </button>
        <button type="button" className="danger" disabled={pending} onClick={() => del.ask(remove)}>
          {del.armed ? "Tap Again To Delete" : "Delete Meal"}
        </button>
      </div>
    </Sheet>
  );
}
