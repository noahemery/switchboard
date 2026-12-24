import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

// Food goals and labels: the demo user's targets, switching a day to rest, changing the goal,
// and adding a food by reading its nutrition label (the mock model reads any photo the same).
test("targets, a rest day, new goals, and a food from its label", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await page.goto("/food");
  const totals = page.getByRole("region", { name: "Totals and targets" });
  await expect(totals).toContainText("kcal left", { timeout: 30_000 });

  // The demo user trains on Tuesdays (the mock clock's day); switch today to rest.
  const before = await totals.locator(".t-sub").innerText();
  await page.getByRole("button", { name: /Training day\. Tap to switch/ }).click();
  await expect(page.getByRole("button", { name: /Rest day\. Tap to switch/ })).toBeVisible();
  await expect(totals.locator(".t-sub")).not.toHaveText(before);

  // New goal: the preview updates, saving returns to Food.
  await page.getByRole("link", { name: "Food goals" }).click();
  await expect(page.getByRole("heading", { name: "Food Goals", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const preview = page.getByRole("region", { name: "Your targets" });
  const was = await preview.innerText();
  await page.getByRole("button", { name: "Lose Fat" }).click();
  await expect(preview).not.toHaveText(was);
  await page.getByRole("button", { name: "Save Goals" }).click();
  await expect(page).toHaveURL(/\/food$/);

  // Add a food from its label, then log it in the same step.
  await page.locator(".section-h").getByRole("button", { name: "Add" }).click();
  await page
    .locator(".label-btn input[type=file]")
    .setInputFiles(fileURLToPath(new URL("./label-photo.png", import.meta.url)));
  await expect(page.getByRole("dialog").getByLabel("Name", { exact: true })).toHaveValue(
    "Protein Bar, Peanut Butter",
  );
  await expect(page.getByRole("dialog").getByLabel("Calories", { exact: true })).toHaveValue("230");
  await page.getByRole("button", { name: "Add And Log 1 Serving" }).click();
  await expect(page.getByText("Logged Protein Bar, Peanut Butter")).toBeVisible();
});
