import { expect, test } from "@playwright/test";

test("signed-out visitors are sent to sign in", async ({ page }) => {
  await page.goto("/today");
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole("heading", { name: "Sign In" })).toBeVisible();
});

test("mock sign-in opens today", async ({ page }) => {
  await page.goto("/signin");
  await expect(page.getByText("Mock Mode", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign In As Demo User" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
});

test("root redirects to today, then sign in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/signin$/);
});
