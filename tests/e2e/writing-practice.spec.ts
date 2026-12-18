import { expect, test, type Page } from "@playwright/test";

import { waitForHydration } from "./hydration";

const mockUrl = "http://127.0.0.1:3101";
const apiKey = "aihub_sandbox_" + "A".repeat(43);
const exerciseId = "123e4567-e89b-42d3-a456-426614174000";
const declaredUser = "00000000-0000-4000-8000-000000000001";

interface PracticeRequest {
  method: string;
  path: string;
  sessionId: string | null;
  exerciseId: string | null;
  idempotencyKey: string | null;
  body: Record<string, unknown> | null;
}

async function openDemo(page: Page) {
  await page.addInitScript((identity: string) => {
    window.sessionStorage.setItem("writing-practice-identity", identity);
  }, declaredUser);
  await page.goto("/app/demo/writing-practice");
  await waitForHydration(page);
  await page.getByLabel("API key").fill(apiKey);
}

test("create, grade, submit, reload and reopen keep the BFF's own session and keys", async ({
  page,
  request,
}) => {
  await openDemo(page);
  const readRequests = async () =>
    (
      (await (
        await request.get(`${mockUrl}/__test__/practice/requests`)
      ).json()) as { requests: PracticeRequest[] }
    ).requests;
  const before = (await readRequests()).length;

  await page.getByRole("button", { name: "Create or reopen" }).click();
  await expect(page.getByRole("status")).toContainText(
    `Exercise ready: ${exerciseId}`
  );
  const created = (await readRequests()).slice(before);
  expect(created).toHaveLength(1);
  // The caller session is a UUIDv4 created by the BFF, not the browser.
  expect(created[0]!.sessionId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );
  const createKey = created[0]!.idempotencyKey;
  expect(createKey).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);

  // The real bundle in the iframe drives the relay: grading and submitting
  // from its own controls create the keys, and the BFF persists them.
  const frame = page.frameLocator("iframe");
  await expect(
    frame.getByRole("heading", { name: "Write a short answer." })
  ).toBeVisible();
  const answer = frame.getByRole("textbox", { name: "Answer for question 1" });
  await answer.fill("increases");
  await frame.getByRole("button", { name: "Grade answer" }).click();
  await answer.fill("falls");
  await frame.getByRole("button", { name: "Submit attempt" }).click();
  await expect
    .poll(async () =>
      (await readRequests()).slice(before).map((item) => item.idempotencyKey)
    )
    .toEqual([
      createKey,
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    ]);
  const [, gradeKey, attemptKey] = (await readRequests())
    .slice(before)
    .map((item) => item.idempotencyKey);

  // Reload: the BFF keeps the session and the replay results, so the page
  // recovers, reopens the stored exercise, and never dispatches again.
  await page.reload();
  await waitForHydration(page);
  // The key is memory-only by design, so the visitor re-enters it.
  await page.getByLabel("API key").fill(apiKey);
  await expect(page.getByRole("status")).toContainText(
    `Reopened ${exerciseId}`
  );
  await page.getByRole("button", { name: "Create or reopen" }).click();
  await expect(page.getByRole("status")).toContainText(
    `Exercise ready: ${exerciseId}`
  );
  const afterReload = (await readRequests()).slice(before);
  // No POST dispatched a second time: the replay and the cached results kept
  // every key to its one original dispatch.
  expect(
    afterReload
      .filter((item) => item.idempotencyKey !== null)
      .map((item) => item.idempotencyKey)
  ).toEqual([createKey, gradeKey, attemptKey]);
  // The reopen reads the stored exercise and its attempt history.
  expect(
    afterReload.filter((item) => item.method === "GET").map((item) => item.path)
  ).toEqual([
    `/v2/ielts/writing/practice-exercises/${exerciseId}`,
    `/v2/ielts/writing/practice-exercises/${exerciseId}/attempts`,
  ]);
});
