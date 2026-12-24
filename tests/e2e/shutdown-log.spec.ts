import { expect, test } from "@playwright/test";

// Shutdown: energy, a reflection answer, an experiment, then Plan Tomorrow. Then log unplanned
// activity on the Log tab. Mock mode only (server clock 08:30 Tuesday, Oct 6).
test("shutdown plans tomorrow, and the log takes unplanned activity", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);

  await page.goto("/shutdown");
  await expect(page.getByRole("heading", { name: "Shutdown", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Energy 4 of 5" }).click();
  await expect(page.getByRole("button", { name: "Energy 4 of 5" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByLabel("What went well today?").fill("Finished the lab report");
  await page.getByLabel("Tomorrow I'll try (one experiment)").fill("Phone in another room");
  await page.getByLabel("Anything the Director should know about tomorrow?").fill("Dentist at 9");
  await page.getByRole("button", { name: "Plan Tomorrow" }).click();
  await expect(page.getByRole("heading", { name: "Wednesday, Oct 7" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Replan Tomorrow" })).toBeVisible();

  // Everything was saved: a reload shows it.
  await page.reload();
  await expect(page.getByLabel("What went well today?")).toHaveValue("Finished the lab report");
  await expect(page.getByRole("button", { name: "Energy 4 of 5" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.goto("/log");
  await expect(page.getByRole("heading", { name: "Trends, Last 14 Days" })).toBeVisible();
  await page.getByLabel("What did you do?").fill("Helped a friend move");
  await page.getByLabel("From", { exact: true }).fill("07:00");
  await page.getByLabel("To", { exact: true }).fill("07:45");
  await page.getByRole("button", { name: "Add To Today's Log" }).click();
  await expect(page.getByText("Helped a friend move (unplanned)")).toBeVisible();
  await page.getByRole("button", { name: "Remove Helped a friend move" }).click();
  await expect(page.getByText("Helped a friend move (unplanned)")).toBeHidden();

  // Export downloads with the session (v4 shapes), and Delete Account asks to type DELETE.
  const json = await page.request.get("/api/export?format=json");
  expect(json.status()).toBe(200);
  expect(json.headers()["content-disposition"]).toMatch(/switchboard-2026-10-06\.json/);
  const data = await json.json();
  expect(data.schema).toBe(4);
  expect(data.plans.map((p: { id: string }) => p.id)).toContain("2026-10-07");
  const csv = await page.request.get("/api/export?format=csv");
  expect((await csv.text()).split("\n")[0]).toBe(
    "date,wake,bed,sleep_h,biocharge,rhr,hrv,steps,snoozes,energy,planned,done,partial,skipped,unlogged,pct_done,notes,experiment",
  );
});

test("settings offers downloads and a typed confirm for Delete Account", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Download All (JSON)" })).toBeVisible();
  await page.getByRole("button", { name: "Delete Account" }).click();
  const confirm = page.getByRole("button", { name: "Delete My Account For Good" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await expect(confirm).toBeEnabled();
  await page.getByRole("button", { name: "Cancel" }).click();
});
