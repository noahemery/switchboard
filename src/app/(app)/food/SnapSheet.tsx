"use client";

/* eslint-disable @next/next/no-img-element -- a local preview of the user's own photo */

import { useEffect, useState, useTransition } from "react";
import { scaleNutrients, sumNutrients, type EstimateLine } from "@/core/food";
import type { LogEntryView } from "@/server/food";
import { CloseIcon } from "@/ui/icons";
import { base64Of, shrinkPhoto } from "@/ui/photo";
import { Sheet } from "@/ui/Sheet";
import { estimateAction, logEntryAction } from "./actions";
import type { Toast } from "./FoodView";
import { Macros, Stepper } from "./parts";

interface Line extends EstimateLine {
  /** Nutrients for one serving, so the stepper can rescale. */
  per: EstimateLine["nutrients"];
  save: boolean;
}

/**
 * Estimate a meal from a photo or a sentence. The model matches the user's own foods first;
 * the user checks the list, then it is logged like anything else. Photos are not stored.
 */
export function SnapSheet({
  file,
  logDate,
  onClose,
  onLogged,
  toast,
}: {
  file: File | null;
  logDate: string | null;
  onClose: () => void;
  onLogged: (r: { ok: true; value: LogEntryView }) => void;
  toast: Toast;
}) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [lines, setLines] = useState<Line[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!file) return;
    let live = true;
    // Server actions take about 1 MB, so a busy photo gets a second, smaller pass.
    shrinkPhoto(file, 1024, 0.75)
      .then((url) => (base64Of(url).length > 880_000 ? shrinkPhoto(file, 768, 0.6) : url))
      .then((url) => live && setPhoto(url))
      .catch((e: Error) => live && setPhotoError(e.message));
    return () => {
      live = false;
    };
  }, [file]);

  const estimate = () =>
    start(async () => {
      setError(null);
      const r = await estimateAction({
        description: text.trim(),
        photo: photo ? { mediaType: "image/jpeg", data: base64Of(photo) } : null,
      });
      if (!r.ok) return setError(r.error);
      if (!r.value.length)
        return setError("Could not make out any food. Add a few words and try again.");
      setLines(
        r.value.map((l) => ({
          ...l,
          per: scaleNutrients(l.nutrients, 1 / l.servings),
          save: false,
        })),
      );
    });

  const set = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls && ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const portion = (l: Line) => scaleNutrients(l.per, l.servings);

  const logIt = () =>
    start(async () => {
      if (!lines?.length) return;
      const r = await logEntryAction({
        date: logDate,
        lines: lines.map((l) =>
          l.foodId
            ? { foodId: l.foodId, servings: l.servings }
            : {
                servings: l.servings,
                name: l.name,
                servingLabel: l.servingLabel,
                nutrients: portion(l),
                save: l.save,
              },
        ),
        source: photo ? "photo" : "text",
      });
      if (!r.ok) return toast(r.error, { bad: true });
      onLogged(r);
    });

  if (lines) {
    const total = sumNutrients(lines.map(portion));
    return (
      <Sheet title="Check It" onClose={onClose}>
        <p className="note">
          Adjust the amounts, then log it. Items marked Guess are new; save the ones you eat often.
        </p>
        {lines.length ? (
          <div className="group est">
            {lines.map((l, i) => (
              <div key={i} className="eline">
                <div className="etop">
                  <span className="ename">
                    {l.name}
                    {l.foodId ? null : <span className="tag-pill">Guess</span>}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${l.name}`}
                    onClick={() => setLines((ls) => ls && ls.filter((_, j) => j !== i))}
                  >
                    <CloseIcon />
                  </button>
                </div>
                <div className="portion">
                  <Stepper
                    value={l.servings}
                    onChange={(v) => set(i, { servings: v })}
                    label={l.name}
                  />
                  <span className="pl">× {l.servingLabel}</span>
                </div>
                <Macros n={portion(l)} full />
                {l.foodId ? null : (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={l.save}
                      onChange={(e) => set(i, { save: e.currentTarget.checked })}
                    />
                    <span>Save to my foods</span>
                  </label>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="note">Everything is removed.</p>
        )}
        <div className="est-total">
          <b>Total</b> <Macros n={total} full />
        </div>
        <div className="stack" style={{ marginTop: 14 }}>
          <button
            type="button"
            className="primary"
            disabled={pending || !lines.length}
            onClick={logIt}
          >
            {pending ? "Logging" : "Log It"}
          </button>
          <button type="button" className="ghost" disabled={pending} onClick={() => setLines(null)}>
            Back
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={file ? "Estimate From A Photo" : "Describe It"} onClose={onClose}>
      {file ? (
        photo ? (
          <img className="snap" src={photo} alt="Your photo" />
        ) : photoError ? (
          <div className="banner" role="alert">
            {photoError}
          </div>
        ) : (
          <p className="note" role="status">
            Getting the photo ready
          </p>
        )
      ) : null}
      <label className="f" htmlFor="snap-text">
        {file ? "Anything the photo misses? (optional)" : "What did you eat?"}
      </label>
      <textarea
        id="snap-text"
        className="field"
        rows={file ? 2 : 3}
        maxLength={300}
        autoFocus={!file}
        placeholder={
          file
            ? "Like: 93/7 beef, about 6 oz"
            : "Like: burrito bowl from Chipotle, chicken, rice, beans, cheese"
        }
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
      />
      <p className="note">
        Your saved foods are matched first, so this gets better the more you save.
        {file ? " The photo is used for this estimate only and not kept." : ""}
      </p>
      {error ? (
        <div className="banner" role="alert">
          {error}
        </div>
      ) : null}
      <button
        type="button"
        className="primary"
        style={{ marginTop: 10 }}
        disabled={pending || (file ? !photo : !text.trim())}
        onClick={estimate}
      >
        {pending ? "Estimating" : "Estimate"}
      </button>
    </Sheet>
  );
}
