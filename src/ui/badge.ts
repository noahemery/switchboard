type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/**
 * Puts the number of finished blocks still to log on the Home Screen icon, or clears it at 0.
 * iPhone shows badges only for the installed app with notifications allowed; elsewhere this
 * quietly does nothing.
 */
export function setLogBadge(count: number): void {
  if (typeof navigator === "undefined") return;
  const nav = navigator as BadgeNavigator;
  try {
    const done = count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.();
    done?.catch(() => undefined);
  } catch {
    // Not supported here.
  }
}
