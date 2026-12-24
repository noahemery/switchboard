"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { FoodIcon, LogIcon, TasksIcon, TodayIcon } from "./icons";

/** Four tabs (research: few tabs, one-word labels with icons). Notes and Shutdown live inside. */
const tabs: Array<{ href: string; label: string; icon: ReactNode; match: string[] }> = [
  { href: "/today", label: "Today", icon: <TodayIcon />, match: ["/today"] },
  { href: "/tasks", label: "Tasks", icon: <TasksIcon />, match: ["/tasks", "/notes"] },
  { href: "/food", label: "Food", icon: <FoodIcon />, match: ["/food"] },
  { href: "/log", label: "Log", icon: <LogIcon />, match: ["/log", "/shutdown"] },
];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

export function TabBar() {
  const path = usePathname() ?? "";
  // Setup is a focused flow with its own Back and Next buttons.
  if (under(path, "/onboarding")) return null;
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map((t) => {
        const on = t.match.some((m) => under(path, m));
        // "page" only on the tab's own page; "true" marks the section on its other pages.
        const current = path === t.href ? "page" : on ? "true" : undefined;
        return (
          <Link key={t.href} href={t.href} aria-current={current}>
            {t.icon}
            <span>{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
