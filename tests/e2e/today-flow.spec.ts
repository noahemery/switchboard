import { expect, test } from "@playwright/test";

// Walks the morning gate, plans, logs a skip with a reason, and replans. Mock mode only.
test("gate, plan, skip with a reason, replan", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);

  // Morning gate: two check-ins, then the body step. The server clock is 08:30 local on a
  // fresh in-memory database, so the gate is always open and there is no plan yet.
  await expect(page.getByText("Good morning. Up first, then the plan.")).toBeVisible();
  await page.getByRole("button", { name: "Feet on the floor" }).click();
  await page.getByRole("button", { name: "Lights on" }).click();
  await expect(page.getByText("You're up. Quick body check.")).toBeVisible();
  await page.getByLabel("Body data from your Shortcut").fill("sleepmin=412;wake=06:05;steps=8123");
  await page.getByRole("button", { name: "Save And See My Day" }).click();

  // No plan yet: Plan My Day.
  await expect(page.getByText("Tuesday, Oct 6")).toBeVisible();
  await page.getByRole("button", { name: "Plan My Day" }).last().click();
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Now, until 8:50a")).toBeVisible();

  const versionText = await page.getByText(/Plan version \d+$/).textContent();
  const version = Number(/Plan version (\d+)/.exec(versionText ?? "")?.[1]);

  // Mark the first block skipped with a reason.
  await page.getByRole("button", { name: "Log how it went: Wake up and breakfast" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Skipped" }).click();
  await sheet.getByRole("button", { name: "Too tired" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Skipped: Too tired")).toBeVisible();

  // Replan with a note and see the new version.
  await page.getByRole("button", { name: "Replan", exact: true }).click();
  await page.getByLabel("What changed? (optional)").fill("Class got cancelled");
  await page.getByRole("button", { name: "Replan From Now" }).click();
  await expect(page.getByText(new RegExp(`Plan version ${version + 1}$`))).toBeVisible({
    timeout: 30_000,
  });
  // The skipped block ended before now, so the replan keeps it and its outcome.
  await expect(page.getByText("Skipped: Too tired")).toBeVisible();

  // Rebuild The Whole Day keeps the outcome on the same block.
  await page.getByRole("button", { name: "Replan", exact: true }).click();
  await page.getByRole("button", { name: "Rebuild The Whole Day" }).click();
  await expect(page.getByText(new RegExp(`Plan version ${version + 2}$`))).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Skipped: Too tired")).toBeVisible();
});
