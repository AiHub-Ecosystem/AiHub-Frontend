import { expect, test } from "@playwright/test";

test("Customer web root redirects unauthenticated visitors to Console sign-in", async ({
  page,
}) => {
  await page.goto("/app");
  await expect(page).toHaveURL(/\/app\/login\?next=%2Fapp%2Fconsole/);
});
