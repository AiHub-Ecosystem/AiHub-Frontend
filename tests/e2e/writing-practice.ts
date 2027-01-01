import type { APIRequestContext, Page } from "@playwright/test";

import { waitForHydration } from "./hydration";

export const mockUrl = "http://127.0.0.1:3101";
export const apiKey = "aihub_sandbox_" + "A".repeat(43);
export const productionKey = "aihub_prod_e2e_production_key";
export const exerciseId = "123e4567-e89b-42d3-a456-426614174000";
const declaredUser = "00000000-0000-4000-8000-000000000001";

interface PracticeRequest {
  method: string;
  path: string;
  sessionId: string | null;
  exerciseId: string | null;
  idempotencyKey: string | null;
  body: Record<string, unknown> | null;
}

export async function openDemo(page: Page, origin = "") {
  await page.addInitScript((identity: string) => {
    window.sessionStorage.setItem("writing-practice-identity", identity);
  }, declaredUser);
  await page.goto(`${origin}/app/demo/writing-practice`);
  await waitForHydration(page);
  await page.getByLabel("Mã API").fill(apiKey);
  await openSavedControls(page);
}

/** The practice-session and reopen controls start collapsed. */
export async function openSavedControls(page: Page) {
  await page.getByText("Mở phiên luyện tập hoặc bài đã lưu").click();
}

/** Leaving an open live exercise always asks first. */
export async function confirmLeaving(page: Page, button: string) {
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: button, exact: true })
    .click();
}

export async function practiceRequests(request: APIRequestContext) {
  const response = await request.get(`${mockUrl}/__test__/practice/requests`);
  return ((await response.json()) as { requests: PracticeRequest[] }).requests;
}

export function watchPracticeRoutes(page: Page) {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/app/api/demo/writing-practice/"))
      calls.push(request.url());
  });
  return calls;
}
