import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/tick/route";
import { handleTickRequest, isCronAuthorized } from "@/server/tick";
import { callTick } from "../../infra/cron-worker/src/index";

const req = (auth?: string) =>
  new Request("http://localhost/api/tick", {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
  });

describe("isCronAuthorized", () => {
  it("accepts only the exact bearer secret", () => {
    expect(isCronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
    expect(isCronAuthorized("Bearer s3cre", "s3cret")).toBe(false);
    expect(isCronAuthorized("Bearer s3cret-and-more", "s3cret")).toBe(false);
    expect(isCronAuthorized("s3cret", "s3cret")).toBe(false);
    expect(isCronAuthorized(null, "s3cret")).toBe(false);
  });

  it("rejects everything when no secret is configured", () => {
    expect(isCronAuthorized("Bearer ", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
  });
});

describe("POST /api/tick", () => {
  it("returns 401 without the secret", async () => {
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect(await POST(req("Bearer guess")).then((r) => r.status)).toBe(401);
  });

  it("returns 401 for a wrong secret and does not run", async () => {
    const run = vi.fn();
    const res = await handleTickRequest(req("Bearer nope"), { secret: "right", run });
    expect(res.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it("runs the tick and returns the counts", async () => {
    const now = new Date("2026-10-06T12:00:00Z");
    const run = vi.fn(async () => ({ planned: 1, pushed: 2, skipped: 3 }));
    const res = await handleTickRequest(req("Bearer right"), {
      secret: "right",
      run,
      now: () => now,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, planned: 1, pushed: 2, skipped: 3 });
    expect(run).toHaveBeenCalledWith(now);
  });

  it("returns 500 when the tick throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const run = vi.fn(async () => {
      throw new Error("no db");
    });
    const res = await handleTickRequest(req("Bearer right"), { secret: "right", run });
    expect(res.status).toBe(500);
  });
});

describe("cron worker", () => {
  it("POSTs to /api/tick with the secret", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    await callTick({ APP_URL: "https://app.example/", CRON_SECRET: "s" }, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("https://app.example/api/tick", {
      method: "POST",
      headers: { Authorization: "Bearer s" },
    });
  });

  it("throws on a failed tick so the cron run shows as failed", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 401 }));
    await expect(
      callTick({ APP_URL: "https://app.example", CRON_SECRET: "s" }, fetchImpl),
    ).rejects.toThrow(/401/);
  });
});
