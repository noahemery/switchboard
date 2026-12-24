/**
 * Tasks and resume notes CRUD against PGlite, and that the Director's context picks them up.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMockCalendar } from "@/adapters/calendar/mock";
import type { Db } from "@/server/db/client";
import { loadContext } from "@/server/director";
import { getResumeNote, upsertResumeNote } from "@/server/repos/resume-notes";
import { upsertSettings } from "@/server/repos/settings";
import { getTask, listOpenTasks } from "@/server/repos/tasks";
import {
  completeTask,
  createTask,
  editTask,
  loadResumeNotes,
  loadTasksPage,
  removeTask,
  saveResumeNote,
} from "@/server/tasks";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const areas = [
  { key: "school", label: "School" },
  { key: "work", label: "Work" },
  { key: "clubs", label: "Clubs" },
];

let t: TestDb;
let db: Db;
let userId: string;
let otherId: string;

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await insertUser(db, "a@example.com", "Avery")).id;
  otherId = (await insertUser(db, "b@example.com", "Blake")).id;
  await upsertSettings(db, { userId, tz: "America/Chicago", areas });
  await upsertSettings(db, { userId: otherId, areas });
});

afterEach(async () => {
  await t.close();
});

async function mustCreate(input: Parameters<typeof createTask>[2], uid = userId) {
  const r = await createTask(db, uid, input);
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r.value;
}

describe("tasks CRUD", () => {
  it("creates a task with normalized fields", async () => {
    const task = await mustCreate({
      title: " Lab report ",
      area: "work",
      estimateMin: 60,
      due: "2026-10-09",
      high: true,
      note: "draft only",
    });
    expect(task).toMatchObject({
      title: "Lab report",
      area: "work",
      estimateMin: 60,
      due: "2026-10-09",
      high: true,
      note: "draft only",
      done: false,
    });
    expect((await getTask(db, userId, task.id))?.userId).toBe(userId);
  });

  it("quick capture puts a title-only task in the first area; unknown areas fall back", async () => {
    expect((await mustCreate({ title: "Buy stamps" })).area).toBe("school");
    expect((await mustCreate({ title: "x", area: "nope" })).area).toBe("school");
    expect((await mustCreate({ title: "y", area: "clubs" })).area).toBe("clubs");
  });

  it("rejects bad input without saving", async () => {
    const r = await createTask(db, userId, { title: "x", estimateMin: 0, due: "2026-02-30" });
    expect(r.ok).toBe(false);
    expect(await listOpenTasks(db, userId)).toHaveLength(0);
  });

  it("edits every field and bumps updated_at", async () => {
    const task = await mustCreate({ title: "Old", area: "school" });
    const before = (await getTask(db, userId, task.id))!.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    const r = await editTask(db, userId, task.id, {
      title: "New",
      area: "clubs",
      estimateMin: "90",
      due: "2026-11-01",
      high: true,
      note: "bring laptop",
    });
    expect(r.ok && r.value).toMatchObject({
      title: "New",
      area: "clubs",
      estimateMin: 90,
      due: "2026-11-01",
      high: true,
      note: "bring laptop",
    });
    const after = (await getTask(db, userId, task.id))!.updatedAt;
    expect(after.getTime()).toBeGreaterThan(before.getTime());

    const cleared = await editTask(db, userId, task.id, {
      title: "New",
      estimateMin: null,
      due: "",
    });
    expect(cleared.ok && cleared.value).toMatchObject({
      estimateMin: null,
      due: null,
      high: false,
      note: null,
    });
  });

  it("completes and undoes a task", async () => {
    const task = await mustCreate({ title: "Essay" });
    const done = await completeTask(db, userId, task.id, true);
    expect(done.ok && done.value.done).toBe(true);
    expect((await getTask(db, userId, task.id))!.doneAt).toBeInstanceOf(Date);
    expect(await listOpenTasks(db, userId)).toHaveLength(0);

    const undone = await completeTask(db, userId, task.id, false);
    expect(undone.ok && undone.value.done).toBe(false);
    expect((await getTask(db, userId, task.id))!.doneAt).toBeNull();
    expect(await listOpenTasks(db, userId)).toHaveLength(1);
  });

  it("deletes a task", async () => {
    const task = await mustCreate({ title: "Gone soon" });
    expect((await removeTask(db, userId, task.id)).ok).toBe(true);
    expect(await getTask(db, userId, task.id)).toBeUndefined();
    expect((await removeTask(db, userId, task.id)).ok).toBe(false);
  });

  it("never touches another user's tasks", async () => {
    const theirs = await mustCreate({ title: "Theirs" }, otherId);
    expect((await editTask(db, userId, theirs.id, { title: "Mine now" })).ok).toBe(false);
    expect((await completeTask(db, userId, theirs.id, true)).ok).toBe(false);
    expect((await removeTask(db, userId, theirs.id)).ok).toBe(false);
    expect(await getTask(db, otherId, theirs.id)).toMatchObject({ title: "Theirs", doneAt: null });
  });

  it("filters the Tasks page by area", async () => {
    await mustCreate({ title: "S1", area: "school" });
    await mustCreate({ title: "S2", area: "school" });
    const w = await mustCreate({ title: "W1", area: "work" });
    await completeTask(db, userId, w.id, true);
    await mustCreate({ title: "Other user", area: "school" }, otherId);

    const school = await loadTasksPage(db, userId, "school", new Date("2026-10-05T03:00:00Z"));
    expect(school.filter).toBe("school");
    expect(school.open.map((x) => x.title).sort()).toEqual(["S1", "S2"]);
    expect(school.done).toHaveLength(0);
    expect(school.openByArea).toEqual({ school: 2 });
    expect(school.today).toBe("2026-10-04"); // Chicago local date

    const work = await loadTasksPage(db, userId, "work");
    expect(work.open).toHaveLength(0);
    expect(work.done.map((x) => x.title)).toEqual(["W1"]);

    const all = await loadTasksPage(db, userId, "not-an-area");
    expect(all.filter).toBeNull();
    expect(all.open).toHaveLength(2);
    expect(all.done).toHaveLength(1);
  });
});

describe("resume notes", () => {
  it("keeps one note per area and updates updated_at on each save", async () => {
    const t1 = new Date("2026-10-05T14:00:00Z");
    const t2 = new Date("2026-10-05T16:30:00Z");
    await upsertResumeNote(db, { userId, area: "school", note: "Stopped at q4" }, t1);
    const row = await upsertResumeNote(db, { userId, area: "school", note: "Stopped at q6" }, t2);
    expect(row).toMatchObject({ note: "Stopped at q6" });
    expect(row.updatedAt.toISOString()).toBe(t2.toISOString());
    expect((await getResumeNote(db, userId, "school"))!.note).toBe("Stopped at q6");
    await upsertResumeNote(db, { userId: otherId, area: "school", note: "Theirs" }, t1);
    expect((await getResumeNote(db, userId, "school"))!.note).toBe("Stopped at q6");
  });

  it("saves through the server function with a formatted time, only for real areas", async () => {
    const r = await saveResumeNote(db, userId, "work", "  Next: email manager  ");
    expect(r.ok && r.value.note).toBe("Next: email manager");
    expect(r.ok && r.value.updated).toMatch(/\d:\d\d/);
    expect((await saveResumeNote(db, userId, "nope", "x")).ok).toBe(false);

    const notes = await loadResumeNotes(db, userId);
    expect(notes.map((n) => n.area)).toEqual(["school", "work", "clubs"]);
    expect(notes[0]).toMatchObject({ note: "", updated: null });
    expect(notes[1]).toMatchObject({ label: "Work", note: "Next: email manager" });
    expect(notes[1]!.updated).not.toBeNull();
  });
});

describe("Director context", () => {
  it("includes open tasks (not completed or deleted ones) and resume notes", async () => {
    const keep = await mustCreate({
      title: "Problem set",
      area: "school",
      estimateMin: 90,
      high: true,
    });
    const edited = await mustCreate({ title: "Draft", area: "work" });
    await editTask(db, userId, edited.id, {
      title: "Final draft",
      area: "work",
      due: "2026-10-09",
    });
    const finished = await mustCreate({ title: "Finished" });
    await completeTask(db, userId, finished.id, true);
    const reopened = await mustCreate({ title: "Reopened", area: "clubs" });
    await completeTask(db, userId, reopened.id, true);
    await completeTask(db, userId, reopened.id, false);
    const deleted = await mustCreate({ title: "Deleted" });
    await removeTask(db, userId, deleted.id);
    await mustCreate({ title: "Someone else" }, otherId);
    await saveResumeNote(db, userId, "school", "Stopped at q4");
    await saveResumeNote(db, userId, "school", "Stopped at q6");

    const { ctx } = await loadContext(
      { db, calendar: createMockCalendar("demo-weekday") },
      userId,
      "2026-10-05",
    );
    const byTitle = Object.fromEntries(ctx.tasks.map((x) => [x.title, x]));
    expect(Object.keys(byTitle).sort()).toEqual(["Final draft", "Problem set", "Reopened"]);
    expect(byTitle["Problem set"]).toMatchObject({
      id: keep.id,
      area: "school",
      estimateMin: 90,
      high: true,
    });
    expect(byTitle["Final draft"]).toMatchObject({ area: "work", due: "2026-10-09" });
    expect(ctx.resumeNotes).toEqual([
      { area: "school", note: "Stopped at q6", updatedAt: expect.any(String) },
    ]);
  });
});
