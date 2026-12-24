import { expect, test } from "@playwright/test";

// PWA and notifications (T9). Mock mode: no VAPID keys, so turning on push is not offered.
test("manifest and service worker are served", async ({ request }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  const json = await manifest.json();
  expect(json).toMatchObject({ name: "Switchboard", display: "standalone", start_url: "/today" });
  for (const icon of json.icons as Array<{ src: string }>) {
    expect((await request.get(icon.src)).ok()).toBe(true);
  }
  const sw = await request.get("/sw.js");
  expect(sw.ok()).toBe(true);
  expect(await sw.text()).toContain("notificationclick");
});

test("tick refuses calls without the cron secret", async ({ request }) => {
  const res = await request.post("/api/tick");
  expect(res.status()).toBe(401);
});

test("settings saves the block nudge choice", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  const nudges = page.getByLabel("Nudge me when each block starts");
  await expect(nudges).not.toBeChecked();
  await nudges.check();
  await expect(nudges).toBeChecked();
  await expect(nudges).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel("Nudge me when each block starts")).toBeChecked();
  await page.getByLabel("Nudge me when each block starts").uncheck();
  await expect(page.getByLabel("Nudge me when each block starts")).toBeEnabled();
});
