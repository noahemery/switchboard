import Link from "next/link";

interface SegItem {
  href: string;
  label: string;
}

/** Segmented links between sibling pages under one tab (Tasks and Resume Notes). */
export function SegNav({
  items,
  current,
  label,
}: {
  items: SegItem[];
  current: string;
  label: string;
}) {
  return (
    <nav className="seg" aria-label={label}>
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={i.href === current ? "page" : undefined}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

export const TASK_PAGES: SegItem[] = [
  { href: "/tasks", label: "Tasks" },
  { href: "/notes", label: "Resume Notes" },
];
