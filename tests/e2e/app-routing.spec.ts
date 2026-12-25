import { expect, test } from "@playwright/test";

test("application routes reach authentication and Console", async ({
  request,
}) => {
  const app = await request.get("http://127.0.0.1:3100/app/login");
  expect(app.ok()).toBeTruthy();

  const appRoot = await request.get("http://127.0.0.1:3100/app", {
    maxRedirects: 0,
  });
  expect(appRoot.status()).toBe(307);
  expect(appRoot.headers().location).toBe("/app/console");
});

test("The real Console still requires a session", async ({ page }) => {
  await page.goto("/app/console");
  await expect(page).toHaveURL(/\/app\/login\?next=%2Fapp%2Fconsole/);
});
