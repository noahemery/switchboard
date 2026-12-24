import Link from "next/link";
import type { ReactNode } from "react";
import { BackIcon, GearIcon } from "./icons";

interface PageHeaderProps {
  title: string;
  /** Actions shown to the left of the Settings button. */
  children?: ReactNode;
  /** Shows the Settings gear (off on Settings itself and focused flows). */
  settings?: boolean;
  /** A back link above the title, for pages reached from another page. */
  back?: { href: string; label: string };
}

/** The page title row used on every signed-in page. */
export function PageHeader({ title, children, settings = true, back }: PageHeaderProps) {
  return (
    <>
      {back ? (
        <Link className="back" href={back.href}>
          <BackIcon />
          {back.label}
        </Link>
      ) : null}
      <header className="top">
        <h1>{title}</h1>
        {children || settings ? (
          <div className="right">
            {children}
            {settings ? (
              <Link className="icon-btn" href="/settings" aria-label="Settings">
                <GearIcon />
              </Link>
            ) : null}
          </div>
        ) : null}
      </header>
    </>
  );
}
