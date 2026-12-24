"use client";

import type { Nutrients } from "@/core/food";
import { MinusIcon, PlusIcon } from "@/ui/icons";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""));

/** "250 kcal · 20 g protein". */
export function Macros({ n, full = false }: { n: Nutrients; full?: boolean }) {
  return (
    <span className="macros">
      {Math.round(n.kcal)} kcal · {fmt(n.protein)} g protein
      {full ? ` · ${fmt(n.carbs)} g carbs · ${fmt(n.fat)} g fat` : ""}
    </span>
  );
}

/** Servings stepper in halves; 0 means "remove" where the caller allows it. */
export function Stepper({
  value,
  onChange,
  label,
  min = 0.5,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  min?: number;
  disabled?: boolean;
}) {
  const step = (d: number) =>
    onChange(Math.max(min, Math.min(20, Math.round((value + d) * 2) / 2)));
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button
        type="button"
        className="icon-btn"
        aria-label={`Fewer servings: ${label}`}
        disabled={disabled || value <= min}
        onClick={() => step(-0.5)}
      >
        <MinusIcon />
      </button>
      <span className="v" aria-live="polite">
        {fmt(value)}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label={`More servings: ${label}`}
        disabled={disabled || value >= 20}
        onClick={() => step(0.5)}
      >
        <PlusIcon />
      </button>
    </span>
  );
}

/** kcal, protein, carbs, fat inputs for one serving. */
export function NutrientFields({
  value,
  onChange,
  idPrefix,
}: {
  value: Record<keyof Nutrients, string>;
  onChange: (v: Record<keyof Nutrients, string>) => void;
  idPrefix: string;
}) {
  const field = (k: keyof Nutrients, label: string) => (
    <div>
      <label className="f" htmlFor={`${idPrefix}-${k}`} style={{ marginTop: 0 }}>
        {label}
      </label>
      <input
        id={`${idPrefix}-${k}`}
        className="field"
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        value={value[k]}
        onChange={(e) => onChange({ ...value, [k]: e.currentTarget.value })}
      />
    </div>
  );
  return (
    <div className="row2" style={{ rowGap: 10 }}>
      {field("kcal", "Calories")}
      {field("protein", "Protein (g)")}
      {field("carbs", "Carbs (g)")}
      {field("fat", "Fat (g)")}
    </div>
  );
}

export const toFields = (n: Nutrients | null): Record<keyof Nutrients, string> => ({
  kcal: n ? String(n.kcal) : "",
  protein: n ? String(n.protein) : "",
  carbs: n ? String(n.carbs) : "",
  fat: n ? String(n.fat) : "",
});

export const fromFields = (f: Record<keyof Nutrients, string>): Nutrients | null => {
  const v = (s: string) => (s.trim() === "" ? 0 : Number(s));
  const n = { kcal: v(f.kcal), protein: v(f.protein), carbs: v(f.carbs), fat: v(f.fat) };
  if (f.kcal.trim() === "" || Object.values(n).some((x) => !Number.isFinite(x) || x < 0))
    return null;
  return n;
};

/** Credit Open Food Facts wherever its product data or photos show (ODbL, CC BY-SA). */
export function OffCredit() {
  return (
    <p className="note credit">
      Product data and photos from{" "}
      <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">
        Open Food Facts
      </a>{" "}
      (ODbL, CC BY-SA).
    </p>
  );
}

/** A food's kind, so a new buy (93/7) stands in for the old one (80/20) in saved meals. */
export function KindField({
  value,
  onChange,
  kinds,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  kinds: readonly string[];
  id: string;
}) {
  return (
    <>
      <label className="f" htmlFor={id}>
        Kind (optional)
      </label>
      <input
        id={id}
        className="field"
        list={`${id}-list`}
        autoComplete="off"
        maxLength={40}
        placeholder="Like Ground beef or Greek yogurt"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      <datalist id={`${id}-list`}>
        {kinds.map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      <p className="note">
        Foods of the same kind stand in for each other. Saved meals use whichever one you scanned or
        logged last.
      </p>
    </>
  );
}
