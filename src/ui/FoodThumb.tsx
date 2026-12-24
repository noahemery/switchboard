"use client";

/* eslint-disable @next/next/no-img-element -- product photos come from Open Food Facts or the app's own photo route */

import { useState } from "react";

/** Hue from a name, so a food without a photo keeps the same color everywhere. */
function hue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

/** A food's picture: its product photo or the user's own, else a tinted tile with its initial. */
export function FoodThumb({
  image,
  name,
  size = 44,
}: {
  image: string | null;
  name: string;
  size?: number;
}) {
  const style = { width: size, height: size };
  // A photo that fails to load (a deleted food, a dead link) falls back to the letter tile.
  const [failed, setFailed] = useState<string | null>(null);
  if (image && failed !== image)
    return (
      <img
        className="thumb"
        src={image}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        style={style}
        onError={() => setFailed(image)}
      />
    );
  return (
    <span
      className="thumb thumb-letter"
      aria-hidden="true"
      style={{ ...style, ["--h" as string]: hue(name), fontSize: Math.round(size * 0.42) }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
