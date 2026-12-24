"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { FoodPageData, LogEntryView, ScanResult } from "@/server/food";
import { readCode, type FoundCode } from "@/ui/barcode";
import { FoodThumb } from "@/ui/FoodThumb";
import { Sheet } from "@/ui/Sheet";
import { addProductAction, logEntryAction, lookupBarcodeAction } from "./actions";
import type { Toast } from "./FoodView";
import { KindField, Macros, OffCredit, Stepper } from "./parts";
import type { FoodDraft } from "./sheets";

const canStream = () =>
  typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";

/** The longest of the user's kinds that the product's name contains ("Ground Beef 93/7"). */
export function guessKind(name: string, kinds: readonly string[]): string {
  const n = name.toLowerCase();
  return (
    kinds.filter((k) => n.includes(k.toLowerCase())).sort((a, b) => b.length - a.length)[0] ?? ""
  );
}

export function ScanSheet({
  data,
  logDate,
  onClose,
  onLogged,
  onAddByHand,
  onEdit,
  toast,
}: {
  data: FoodPageData;
  onClose: () => void;
  onLogged: (r: { ok: true; value: LogEntryView }) => void;
  onAddByHand: (draft: FoodDraft) => void;
  /** A past day to log to; null for today. */
  logDate: string | null;
  onEdit: (foodId: string) => void;
  toast: Toast;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [typing, setTyping] = useState(() => !canStream());
  const [camera, setCamera] = useState<"starting" | "on" | "off">("starting");
  const [digits, setDigits] = useState("");
  const [code, setCode] = useState<FoundCode | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [servings, setServings] = useState(1);
  const [kind, setKind] = useState("");
  const [pending, start] = useTransition();

  const look = (found: FoundCode) => {
    setCode(found);
    setError(null);
    start(async () => {
      const r = await lookupBarcodeAction(found);
      if (!r.ok) return setError(r.error);
      setResult(r.value);
      setServings(1);
      setKind(r.value.food?.kind ?? guessKind(r.value.product.name, data.kinds));
    });
  };

  const again = () => {
    setCode(null);
    setResult(null);
    setError(null);
    setDigits("");
  };

  // Live camera: read a frame about four times a second until a barcode turns up.
  const scanning = !typing && !code;
  useEffect(() => {
    if (!scanning) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const v = video.current;
      if (stopped || !v) return;
      if (v.readyState >= 2) {
        try {
          const hit = await readCode(v);
          if (hit && !stopped) {
            navigator.vibrate?.(30);
            look(hit);
            return;
          }
        } catch {
          // A frame the reader could not use; try the next one.
        }
      }
      timer = setTimeout(tick, 250);
    };
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      .then(async (s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        setCamera("on");
        void tick();
      })
      .catch(() => {
        if (stopped) return;
        setCamera("off");
        setTyping(true);
      });
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // look is stable enough: it only sets state and calls a server action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  const fromPhoto = (file: File) =>
    start(async () => {
      try {
        const hit = await readCode(file);
        if (hit) return look(hit);
        setError("No barcode in that photo. Get closer, or type the numbers.");
      } catch {
        setError("Could not read that photo. Type the numbers instead.");
      }
    });

  const p = result?.product;
  const saved = result?.food ?? null;
  const facts = saved?.nutrients ?? p?.perServing ?? p?.per100g ?? null;
  const servingLabel = saved?.servingLabel ?? p?.servingLabel ?? "1 serving";
  const portion = facts
    ? {
        kcal: Math.round(facts.kcal * servings),
        protein: Math.round(facts.protein * servings * 10) / 10,
        carbs: Math.round(facts.carbs * servings * 10) / 10,
        fat: Math.round(facts.fat * servings * 10) / 10,
      }
    : null;

  /** The user's food for this product, saving it first if it is new. */
  const ensureFood = async (): Promise<string | null> => {
    if (saved) return saved.id;
    if (!p) return null;
    const a = await addProductAction({ product: p, kind: kind.trim() || null });
    if (!a.ok) {
      toast(a.error, { bad: true });
      return null;
    }
    return a.value.id;
  };

  const logIt = () =>
    start(async () => {
      const foodId = await ensureFood();
      if (!foodId) return;
      const r = await logEntryAction({
        lines: [{ foodId, servings }],
        source: "barcode",
        date: logDate,
      });
      if (!r.ok) return toast(r.error, { bad: true });
      onLogged(r);
    });

  const saveIt = () =>
    start(async () => {
      if (await ensureFood()) {
        toast(`Saved ${p?.name ?? "it"} to your foods`);
        onClose();
      }
    });

  const draft = (): FoodDraft => ({
    name: p?.name,
    brand: p?.brand ?? null,
    barcode: p?.barcode ?? code?.code,
    image: p?.imageSmallUrl ?? p?.imageUrl ?? null,
  });

  return (
    <Sheet title={result ? "Scanned" : "Scan A Barcode"} onClose={onClose}>
      {p ? (
        <>
          <div className="product">
            <FoodThumb
              image={saved?.image ?? p.imageSmallUrl ?? p.imageUrl}
              name={p.name}
              size={88}
            />
            <div>
              <div className="pname">{saved?.name ?? p.name}</div>
              {p.brand ? <div className="note">{p.brand}</div> : null}
              <div className="note">1 serving = {servingLabel}</div>
            </div>
          </div>
          {saved ? <p className="note">Already in your foods.</p> : null}
          {facts && portion ? (
            <>
              <div className="portion">
                <Stepper value={servings} onChange={setServings} label={p.name} />
                <span className="pl">{servings === 1 ? "serving" : "servings"}</span>
                <Macros n={portion} full />
              </div>
              {!saved ? (
                <KindField value={kind} onChange={setKind} kinds={data.kinds} id="scan-kind" />
              ) : null}
              <div className="stack" style={{ marginTop: 16 }}>
                <button type="button" className="primary" disabled={pending} onClick={logIt}>
                  {pending ? "Logging" : "Log It"}
                </button>
                <div className="row2">
                  {saved ? (
                    <button type="button" className="ghost" onClick={() => onEdit(saved.id)}>
                      Edit Food
                    </button>
                  ) : (
                    <button type="button" className="ghost" disabled={pending} onClick={saveIt}>
                      Save For Later
                    </button>
                  )}
                  <button type="button" className="ghost" onClick={again}>
                    Scan Another
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <p className="note">
                No nutrition facts for this one yet. Copy them from the label once and it is one tap
                after that.
              </p>
              <div className="stack" style={{ marginTop: 12 }}>
                <button type="button" className="primary" onClick={() => onAddByHand(draft())}>
                  Add From The Label
                </button>
                <button type="button" className="ghost" onClick={again}>
                  Scan Another
                </button>
              </div>
            </>
          )}
          {p.imageUrl || p.per100g ? <OffCredit /> : null}
        </>
      ) : code && (pending || !error) ? (
        <p className="note" role="status">
          Looking up {code.code}
        </p>
      ) : (
        <>
          {scanning ? (
            <div className="viewfinder">
              <video ref={video} playsInline muted autoPlay aria-label="Camera" />
              <span className="aim" aria-hidden="true" />
              <p className="vf-note" role="status">
                {camera === "starting" ? "Starting the camera" : "Point at the barcode"}
              </p>
            </div>
          ) : null}
          {error ? (
            <div className="banner" role="alert">
              {error}
            </div>
          ) : null}
          {error && code ? (
            <div className="stack">
              <button type="button" className="primary" onClick={() => onAddByHand(draft())}>
                Add It From The Label
              </button>
              <button type="button" className="ghost" onClick={again}>
                Try Again
              </button>
            </div>
          ) : (
            <form
              className="type-code"
              onSubmit={(e) => {
                e.preventDefault();
                const c = digits.replace(/\D/g, "");
                if (c) look({ code: c, format: "" });
              }}
            >
              {typing && camera === "off" ? (
                <p className="note">
                  The camera is off for this site. Type the numbers under the barcode.
                </p>
              ) : null}
              <label className="f" htmlFor="scan-digits">
                {typing ? "Barcode numbers" : "Or type the numbers"}
              </label>
              <div className="inline">
                <input
                  id="scan-digits"
                  className="field"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={20}
                  placeholder="0 12345 67890 5"
                  value={digits}
                  onChange={(e) => setDigits(e.currentTarget.value.replace(/[^\d ]/g, ""))}
                />
                <button
                  type="submit"
                  className="ghost"
                  disabled={pending || digits.replace(/\D/g, "").length < 8}
                >
                  Look Up
                </button>
              </div>
              <label className="linkbtn file-link">
                Read it from a photo
                <input
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (file) fromPhoto(file);
                  }}
                />
              </label>
            </form>
          )}
        </>
      )}
    </Sheet>
  );
}
