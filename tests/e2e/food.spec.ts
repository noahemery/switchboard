import { expect, test } from "@playwright/test";

// Food: scan a barcode (typed, since the test browser has no camera), see the new 93/7 beef
// stand in for the 80/20 in the saved burrito, log from a sentence, and undo a one-tap log.
// Mock mode only: the mock product database and the mock estimate.
test("scan, swap, describe, and one-tap logging on the Food tab", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await page.getByRole("link", { name: "Food" }).click();
  // The dev server compiles the page on first visit, which can take a while.
  await expect(page.getByRole("heading", { name: "Food", level: 1 })).toBeVisible({
    timeout: 30_000,
  });
  const meal = page.locator(".frow", { hasText: "Beef Burrito" });
  await expect(meal).toContainText("Ground Beef 80/20");

  // Scan the 93/7. The kind is filled in from the name, so it replaces the 80/20 in meals.
  await page.getByRole("button", { name: "Scan" }).click();
  await page.getByLabel(/Barcode numbers|Or type the numbers/).fill("0099900001026");
  await page.getByRole("button", { name: "Look Up" }).click();
  await expect(page.getByRole("dialog").getByText("Ground Beef 93/7")).toBeVisible();
  const kind = page.getByLabel("Kind (optional)");
  if (await kind.isVisible()) await expect(kind).toHaveValue("Ground beef");
  await page.getByRole("button", { name: "Log It" }).click();
  await expect(page.getByText("Logged Ground Beef 93/7")).toBeVisible();
  await expect(meal).toContainText("Ground Beef 93/7");

  // Say what it was; the estimate matches the user's own banana.
  await page.getByRole("button", { name: "Describe" }).click();
  await page.getByLabel("What did you eat?").fill("a banana");
  await page.getByRole("button", { name: "Estimate" }).click();
  await expect(page.getByRole("heading", { name: "Check It" })).toBeVisible();
  // Halves: two taps make it two bananas.
  await page.getByRole("button", { name: "More servings: Banana" }).click();
  await page.getByRole("button", { name: "More servings: Banana" }).click();
  await page.getByRole("button", { name: "Log It" }).click();
  await expect(page.getByText("Logged Banana")).toBeVisible();
  await expect(page.locator(".frow", { hasText: "Banana" }).first()).toContainText("210");

  // One tap logs a usual; Undo takes it back.
  const entries = page.locator(".frow", { hasText: "Greek Yogurt" });
  const before = await entries.count();
  await page.getByRole("button", { name: "Log Greek Yogurt, Coconut, 140 kcal" }).click();
  await expect(entries).toHaveCount(before + 1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(entries).toHaveCount(before);
});
