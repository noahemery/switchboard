"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface ToastItem {
  id: number;
  msg: string;
  bad?: boolean;
  /** Shows an Undo button that runs this and closes the toast. */
  undo?: () => void;
}

/** Short-lived messages (v4 toast): 2.2s, 5s for errors or when there is an Undo. */
export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const live = timers.current;
    return () => live.forEach(clearTimeout);
  }, []);
  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);
  const toast = useCallback(
    (msg: string, opts: { bad?: boolean; undo?: () => void; replace?: boolean } = {}) => {
      const id = ++next.current;
      const { replace, ...rest } = opts;
      // replace: this toast takes over from any still showing (one Undo at a time).
      setToasts((ts) => [...(replace ? [] : ts), { id, msg, ...rest }]);
      const timer = setTimeout(
        () => {
          timers.current.delete(timer);
          dismiss(id);
        },
        opts.bad || opts.undo ? 5000 : 2200,
      );
      timers.current.add(timer);
    },
    [dismiss],
  );
  return { toasts, toast, dismiss };
}

export function Toasts({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={t.bad ? "toast bad" : "toast"}>
          <span>{t.msg}</span>
          {t.undo ? (
            <button
              type="button"
              onClick={() => {
                onDismiss(t.id);
                t.undo?.();
              }}
            >
              Undo
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
