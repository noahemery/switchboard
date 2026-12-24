"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CloseIcon } from "./icons";

interface SheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Bottom sheet over a scrim (v4 SheetHost). Escape, the Close button, a tap on the scrim, or a
 * swipe down closes it.
 */
export function Sheet({ title, onClose, children }: SheetProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  // Whatever had focus when the sheet opened gets it back when it closes.
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  );
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    // Keep the page behind still, and put focus in the sheet unless a field took it.
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const node = ref.current;
    if (node && !node.contains(document.activeElement)) node.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      // Wait a frame: in dev, StrictMode re-runs this effect with the sheet still mounted,
      // and moving focus out then would undo a field's autoFocus.
      requestAnimationFrame(() => {
        if (!node?.isConnected && opener?.isConnected) opener.focus({ preventScroll: true });
      });
    };
  }, [opener]);

  // Swipe down to close, as the grabber suggests. Only from the top of the sheet's scroll, and
  // never from inside a field, so typing and scrolling work as usual.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let startY = 0;
    let dy = 0;
    let dragging = false;
    const onStart = (e: TouchEvent) => {
      const field = (e.target as HTMLElement).closest("input, textarea, select");
      if (el.scrollTop > 0 || e.touches.length !== 1 || field) return;
      startY = e.touches[0]!.clientY;
      dy = 0;
      dragging = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!dragging) return;
      dy = e.touches[0]!.clientY - startY;
      if (dy <= 0 || el.scrollTop > 0) {
        dy = 0;
        el.style.transform = "";
        return;
      }
      e.preventDefault();
      el.style.transition = "none";
      el.style.transform = `translateY(${dy}px)`;
    };
    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      el.style.transition = "transform 0.2s ease-out";
      if (dy > Math.min(120, el.offsetHeight * 0.25)) close.current();
      else el.style.transform = "";
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  return (
    <div
      className="scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
      >
        <div className="sh">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn close" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
