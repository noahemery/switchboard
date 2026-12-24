import { expect, test } from "@playwright/test";

test.use({ timezoneId: "UTC" });

// Brain Dump on Today: capture, confirm with an edit, then replan. Mock mode only.
test("brain dump with an event and an exam, confirmed and replanned", async ({ page }) => {
  await page.goto("/signin");
  // A fresh user, so this does not share the demo user's gate with other specs.
  await page.getByRole("button", { name: "Try As A New User" }).click();
  await page.getByRole("button", { name: "Finish With Defaults" }).click();
  await expect(page).toHaveURL(/\/today$/);
  // Defaults put this user in the browser's zone (UTC here), past the morning gate.
  await page.getByRole("button", { name: "Plan My Day" }).last().click();
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible({ timeout: 30_000 });
  const versionText = await page.getByText(/Plan version \d+$/).textContent();
  const version = Number(/Plan version (\d+)/.exec(versionText ?? "")?.[1]);

  await page.getByRole("button", { name: "Brain Dump" }).click();
  const sheet = page.getByRole("dialog");
  await sheet
    .getByLabel("What is on your mind?")
    .fill(
      "coffee with Ana for an hour this afternoon, then pick up a package at the Post Office. Chem quiz Friday at 9am",
    );
  await sheet.getByRole("button", { name: "Read It" }).click();

  // Confirm screen: an event, a task, and a deadline, editable inline.
  await expect(sheet.getByRole("heading", { name: "Check These" })).toBeVisible();
  await expect(sheet.getByRole("region", { name: /Item 1: Coffee with Ana/ })).toBeVisible();
  await expect(sheet.getByRole("region", { name: /Item 3: Chem quiz/ })).toBeVisible();
  await sheet.getByLabel("Start for Coffee with Ana").fill("15:00");
  await expect(sheet.getByText("Save Post Office as a place")).toBeVisible();
  await sheet.getByRole("button", { name: "Add And Replan" }).click();

  await expect(page.getByText(new RegExp(`Plan version ${version + 1}$`))).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/Added 1 task, 1 event, 1 deadline/)).toBeVisible();
  // The event is planned like a calendar event.
  await expect(page.locator(".tl").getByText("Coffee with Ana")).toBeVisible();
});
