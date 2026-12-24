import type { ReactNode } from "react";
import Link from "next/link";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { getEnv, isMockMode } from "@/server/env";
import { getGoogleAccount } from "@/server/repos/accounts";
import { KeepFresh } from "@/ui/KeepFresh";
import { TabBar } from "@/ui/TabBar";

async function needsReauth(userId: string): Promise<boolean> {
  if (isMockMode()) return false;
  try {
    return (await getGoogleAccount(getDb(), userId))?.needsReauth ?? false;
  } catch {
    return false;
  }
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const reauth = await needsReauth(user.id);
  return (
    <>
      {isMockMode() ? <div className="mockbar">Mock Mode: demo data</div> : null}
      {reauth ? (
        <div className="wrap" style={{ paddingBottom: 0 }}>
          <p className="banner" role="alert">
            Google Calendar is disconnected. <Link href="/signin?reconnect=1">Reconnect</Link> so
            plans include your events.
          </p>
        </div>
      ) : null}
      {children}
      <TabBar />
      <KeepFresh vapidKey={getEnv().VAPID_PUBLIC_KEY ?? null} />
    </>
  );
}
