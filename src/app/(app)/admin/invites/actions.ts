"use server";

import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { createInviteCode } from "@/server/invite-gate";

const input = z.object({
  uses: z.coerce.number().int().min(1).max(100),
  code: z
    .string()
    .max(64)
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v : undefined)),
});

export async function createInviteAction(formData: FormData) {
  const user = await requireUser();
  if (!user.isAdmin) notFound();
  const parsed = input.safeParse({
    uses: formData.get("uses") ?? 1,
    code: formData.get("code") ?? undefined,
  });
  if (!parsed.success) redirect("/admin/invites?error=input");
  if (!hasDatabase()) redirect("/admin/invites?error=no_db");

  let code: string;
  try {
    code = await createInviteCode(getDb(), {
      usesLeft: parsed.data.uses,
      createdBy: user.id,
      ...(parsed.data.code ? { code: parsed.data.code } : {}),
    });
  } catch {
    redirect("/admin/invites?error=create");
  }
  redirect(`/admin/invites?created=${encodeURIComponent(code)}`);
}
