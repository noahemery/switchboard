"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import {
  completeTask,
  createTask,
  editTask,
  removeTask,
  type MutationResult,
  type TaskView,
} from "@/server/tasks";

const fields = z.object({
  title: z.string().max(1000),
  area: z.string().max(100).nullish(),
  estimateMin: z.union([z.number(), z.string().max(10)]).nullish(),
  due: z.string().max(20).nullish(),
  high: z.boolean().optional(),
  note: z.string().max(5000).nullish(),
});
const id = z.uuid();

const NO_DB = { ok: false, errors: ["Saving tasks needs a database. Set DATABASE_URL."] } as const;
const BAD = { ok: false, errors: ["That request was not valid."] } as const;

async function run<T>(
  fn: (userId: string) => Promise<MutationResult<T>>,
): Promise<MutationResult<T>> {
  const user = await requireUser();
  if (!hasDatabase()) return NO_DB;
  try {
    const res = await fn(user.id);
    if (res.ok) revalidatePath("/tasks");
    return res;
  } catch {
    return { ok: false, errors: ["Could not save that. Try again."] };
  }
}

export async function createTaskAction(input: unknown): Promise<MutationResult<TaskView>> {
  const parsed = fields.safeParse(input);
  if (!parsed.success) return BAD;
  return run((userId) => createTask(getDb(), userId, parsed.data));
}

export async function editTaskAction(
  taskId: unknown,
  input: unknown,
): Promise<MutationResult<TaskView>> {
  const pid = id.safeParse(taskId);
  const parsed = fields.safeParse(input);
  if (!pid.success || !parsed.success) return BAD;
  return run((userId) => editTask(getDb(), userId, pid.data, parsed.data));
}

export async function completeTaskAction(
  taskId: unknown,
  done: unknown,
): Promise<MutationResult<TaskView>> {
  const pid = id.safeParse(taskId);
  const pdone = z.boolean().safeParse(done);
  if (!pid.success || !pdone.success) return BAD;
  return run((userId) => completeTask(getDb(), userId, pid.data, pdone.data));
}

export async function deleteTaskAction(taskId: unknown): Promise<MutationResult> {
  const pid = id.safeParse(taskId);
  if (!pid.success) return BAD;
  return run((userId) => removeTask(getDb(), userId, pid.data));
}
