import { expect, test } from "@playwright/test";

// A brand-new mock user walks onboarding and gets a first plan. Mock mode only.
test("new user finishes onboarding and gets a plan", async ({ page }) => {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Try As A New User" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByText("Step 1 of 5: Calendar And Times.")).toBeVisible();
  await page.getByLabel("Wake Up").fill("07:00");
  await page.getByLabel("Time Zone").fill("America/Chicago");
  await page.getByRole("button", { name: "Next", exact: true }).click();

  await page.getByRole("button", { name: "School" }).click();
  await page.getByRole("button", { name: "Work" }).click();
  await page.getByLabel("Add your own area").fill("Robotics Club");
  await page.getByRole("button", { name: "Add Area" }).click();
  await expect(page.getByRole("button", { name: "Robotics Club" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Next", exact: true }).click();

  await page.getByLabel("Home", { exact: true }).fill("Apartment");
  await page.getByLabel("Place 1", { exact: true }).fill("Campus");
  await page.getByLabel("Minutes from home to place 1").fill("15");
  await page.getByRole("button", { name: "Next", exact: true }).click();

  await page.getByLabel(/Ambitious/).check();
  await page.getByRole("button", { name: "Next", exact: true }).click();

  await page
    .getByRole("textbox", { name: "Brain dump" })
    .fill("Finish the lab report\nEmail my advisor");
  await page.getByRole("button", { name: "Finish Setup" }).click();

  // Today: the mock clock is 08:30, so the morning gate opens first.
  await expect(page).toHaveURL(/\/today$/);
  await page.getByRole("button", { name: "Feet on the floor" }).click();
  await page.getByRole("button", { name: "Lights on" }).click();
  await page.getByRole("button", { name: "Skip Today" }).click();

  // The onboarding brain dump waits for a confirm; confirming plans the day.
  await expect(page.getByText("A brain dump is waiting.")).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByLabel("Title").first()).toHaveValue("Finish the lab report");
  await sheet.getByRole("button", { name: "Add And Replan" }).click();
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible({ timeout: 30_000 });

  // The brain dump lines became tasks.
  await page.goto("/tasks");
  await expect(page.getByText("Finish the lab report")).toBeVisible();
  await expect(page.getByText("Email my advisor")).toBeVisible();
});
