/**
 * GET /api/food/image/:id serves a food's own photo to its owner only, with long caching.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/client";
import { foods } from "@/server/db/schema";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

let t: TestDb;
let db: Db;
let session: { id: string } | null = null;

vi.mock("@/server/auth", () => ({ getSessionUser: async () => session }));
vi.mock("@/server/db/client", () => ({ getDb: () => db, hasDatabase: () => true }));

const { GET } = await import("@/app/api/food/image/[id]/route");
const get = (id: string) =>
  GET(new Request(`http://x/api/food/image/${id}`), { params: Promise.resolve({ id }) });

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
});
afterEach(async () => {
  session = null;
  await t.close();
});

describe("food photo route", () => {
  it("returns the owner's photo and nothing to anyone else", async () => {
    const owner = await insertUser(db, "a@example.com");
    const other = await insertUser(db, "b@example.com");
    const [food] = await db
      .insert(foods)
      .values({
        userId: owner.id,
        name: "Oats",
        servingLabel: "1 jar",
        nutrients: { kcal: 1 },
        image: "data:image/png;base64,iVBORw0K",
      })
      .returning();
    session = { id: owner.id };
    const ok = await get(food!.id);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("cache-control")).toContain("private");
    expect(new Uint8Array(await ok.arrayBuffer()).slice(0, 4)).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );

    session = { id: other.id };
    expect((await get(food!.id)).status).toBe(404);
    session = null;
    expect((await get(food!.id)).status).toBe(404);
    session = { id: owner.id };
    expect((await get("not-a-uuid")).status).toBe(404);
  });
});
