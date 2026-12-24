import type { Area } from "@/core/types";

/** CSS color for an area: its saved color, else a token named after its key, else --other. */
export function areaColor(key: string | null, areas: Area[]): string {
  const a = areas.find((x) => x.key === key);
  if (a?.color) return a.color;
  const token = (key ?? "other").toLowerCase().replace(/[^a-z0-9-]/g, "");
  return token ? `var(--${token}, var(--other))` : "var(--other)";
}

export function areaLabel(key: string | null, areas: Area[]): string {
  if (!key) return "Other";
  return areas.find((a) => a.key === key)?.label ?? key;
}
