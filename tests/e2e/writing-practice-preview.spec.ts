import { expect, test, type FrameLocator, type Page } from "@playwright/test";

import { waitForHydration } from "./hydration";
import {
  apiKey,
  exerciseId,
  openDemo,
  openSavedControls,
  practiceRequests,
  productionKey,
  watchPracticeRoutes,
} from "./writing-practice";

const samples = [
  ["multiple_choice_single", "input[type=radio]"],
  ["multiple_choice_multiple", "input[type=checkbox]"],
  ["choose_from_list", "[role=combobox]"],
  ["gap_filling", "input[type=text]"],
  ["annotation", ".annotation-text button"],
  ["reorder", ".reorder-pool-source button"],
  ["short_writing", "textarea[maxlength='1500']"],
  ["long_writing", "textarea[maxlength='4000']"],
] as const;
type Sample = (typeof samples)[number];

async function expectSample(frame: FrameLocator, [type, control]: Sample) {
  await expect(frame.locator(control).first()).toBeVisible();
  const init = await frame.locator("body").getAttribute("data-init");
  expect(init).toContain(`"type":"${type}"`);
  expect(init).not.toMatch(
    /"(?:correct|answers?|answer_key|explanation|sample_answer|ai_grading_rubric|rubric)":/
  );
  if (type === "long_writing") {
    await expect(frame.getByRole("heading", { name: /Task 1/ })).toBeVisible();
    await expect
      .poll(() =>
        frame
          .locator("img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth)
      )
      .toBeGreaterThan(100);
  }
}

async function answerSample(
  frame: FrameLocator,
  [type, control]: Sample,
  text: string
) {
  const first = frame.locator(control).first();
  switch (type) {
    case "multiple_choice_single":
    case "multiple_choice_multiple":
      await expect(first).not.toBeChecked();
      await first.check();
      break;
    case "choose_from_list":
      await first.click();
      await frame.getByRole("option").first().click();
      break;
    case "gap_filling":
      await expect(first).toHaveValue("");
      await first.fill(text);
      break;
    case "annotation":
      await expect(first).toHaveAttribute("aria-pressed", "false");
      await first.dblclick();
      break;
    case "reorder":
      for (let i = await frame.locator(control).count(); i > 0; i--)
        await first.click();
      break;
    case "short_writing":
    case "long_writing":
      await expect(first).toHaveValue("");
      await first.fill(text);
      await frame.getByRole("button", { name: "Grade answer" }).click();
      await expect(frame.getByRole("status")).toContainText(
        /Mock result.*local preview/i
      );
      await expect(frame.locator(".feedback")).toContainText("Score: 8");
  }
}

async function submitAndRetry(frame: FrameLocator) {
  const status = frame.getByRole("status");
  const history = frame.getByRole("region", { name: "Attempt history" });
  await frame.getByRole("button", { name: "Submit attempt" }).click();
  await expect(status).toContainText(/Mock result.*local preview.*8\/10/i);
  await expect(history.getByRole("listitem")).toHaveCount(0);
  await frame.getByRole("button", { name: "Retry" }).click();
  await expect(status).toBeHidden();
  await expect(frame.locator(".feedback")).toHaveCount(0);
}

function frameSize(page: Page) {
  return page.locator("iframe").evaluate((element) => {
    const { clientHeight, contentDocument } = element as HTMLIFrameElement;
    const { scrollHeight, scrollTop } = contentDocument!.documentElement;
    return {
      height: clientHeight,
      hidden: scrollHeight - clientHeight,
      scrollTop,
      atLimit: Math.abs(clientHeight - window.innerHeight * 0.8) <= 1,
    };
  });
}

test("a long exercise scrolls inside its frame, and on a phone with the page", async ({
  page,
}) => {
  await page.goto("/app/demo/writing-practice");
  await waitForHydration(page);
  const selector = page.getByLabel("Dạng bài mẫu");
  const frame = page.frameLocator("iframe");
  const answer = frame.locator("textarea[maxlength='4000']");
  const submit = frame.getByRole("button", { name: "Submit attempt" });
  await selector.selectOption("long_writing");
  await expect(answer).toBeVisible();
  await expect.poll(async () => (await frameSize(page)).atLimit).toBe(true);
  expect((await frameSize(page)).hidden).toBeGreaterThan(0);

  // The result shows at the top of the exercise, far from the button.
  await submit.scrollIntoViewIfNeeded();
  expect((await frameSize(page)).scrollTop).toBeGreaterThan(0);
  await submit.click();
  await expect.soft(frame.getByRole("status")).toBeInViewport();

  // The next exercise starts at its top, in a frame that fits it again.
  await frame.getByRole("button", { name: "Retry" }).scrollIntoViewIfNeeded();
  await selector.selectOption("gap_filling");
  await expect(frame.locator("input[type=text]")).toBeVisible();
  await expect.soft
    .poll(async () => {
      const { hidden, scrollTop, atLimit } = await frameSize(page);
      return { hidden, scrollTop, atLimit };
    })
    .toEqual({ hidden: 0, scrollTop: 0, atLimit: false });

  await page.setViewportSize({ width: 390, height: 720 });
  await selector.selectOption("long_writing");
  await expect(answer).toBeVisible();
  await expect.poll(async () => (await frameSize(page)).hidden).toBe(0);
  expect((await frameSize(page)).height).toBeGreaterThan(720);
});

test("all eight local previews work without a key or practice requests", async ({
  page,
  request,
}) => {
  const calls = watchPracticeRoutes(page);
  const before = await practiceRequests(request);
  await page.addInitScript(() => {
    window.addEventListener("message", ({ data }) => {
      if (data?.protocol === "wispace-micro" && data.type === "init") {
        document.body.dataset.init = JSON.stringify(data.payload);
      }
    });
  });
  await page.goto("/app/demo/writing-practice");
  await waitForHydration(page);
  const selector = page.getByLabel("Dạng bài mẫu");
  const frame = page.frameLocator("iframe");
  await expect(selector).toHaveValue("multiple_choice_single");
  await expect(selector.locator("option:enabled")).toHaveCount(samples.length);
  // A first visit says why live exercises are unavailable.
  await expect(page.getByRole("button", { name: /^Tạo bài “/ })).toBeDisabled();
  await expect(page.getByText("Hãy nhập mã API ở trên trước.")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Tạo hoặc mở lại" })
  ).toBeHidden();
  await openSavedControls(page);
  await expect(
    page.getByRole("button", { name: "Tạo hoặc mở lại" })
  ).toBeDisabled();

  // One visit exercises switching between samples as well as a fresh Retry.
  for (const sample of samples) {
    const [type, control] = sample;
    await test.step(type, async () => {
      if (type !== "multiple_choice_single") await selector.selectOption(type);
      await expect(page.locator("iframe")).toHaveAttribute(
        "src",
        /\/embed\/sandbox\//
      );
      await expectSample(frame, sample);
      // The frame is as tall as its content, and scrolls only at its limit.
      await expect
        .poll(async () => {
          const { hidden, atLimit } = await frameSize(page);
          return hidden === 0 || atLimit;
        })
        .toBe(true);
      for (const text of ["First try", "Different answer"]) {
        await answerSample(frame, sample, text);
        await submitAndRetry(frame);
        await expect(frame.locator(control).first()).toBeEnabled();
        await expect(selector).toHaveValue(type);
      }
      expect(calls).toEqual([]);
    });
  }
  expect(await practiceRequests(request)).toEqual(before);
});

async function openProductionExerciseFromPreview(page: Page) {
  const calls = watchPracticeRoutes(page);
  await page.goto("/app/demo/writing-practice");
  await waitForHydration(page);
  await page.getByLabel("Mã API").fill(productionKey);
  await page.getByLabel("Dạng bài mẫu").selectOption("annotation");
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    /\/embed\/sandbox\//
  );
  await expect(
    page.frameLocator("iframe").locator(".annotation-text")
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /phát sinh chi phí/ }).check();
  await openSavedControls(page);
  expect(calls).toEqual([]);

  await page.getByRole("button", { name: "Tạo hoặc mở lại" }).click();
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    /\/embed\/production\//
  );
}

test("Production can preview in Sandbox and cancel replacing a live exercise", async ({
  page,
}) => {
  await openProductionExerciseFromPreview(page);
  const frame = page.frameLocator("iframe");
  const answer = frame.getByRole("textbox");
  await answer.fill("Keep this draft.");
  const calls = watchPracticeRoutes(page);
  const selector = page.getByLabel("Dạng bài mẫu");
  const dialog = page.getByRole("alertdialog");
  await selector.selectOption("short_writing");
  await dialog.getByRole("button", { name: "Hủy" }).click();
  await expect(selector).toBeFocused();
  await expect(selector).toHaveValue("");
  await expect(answer).toHaveValue("Keep this draft.");

  await selector.selectOption("short_writing");
  await dialog.getByRole("button", { name: "Mở bài mẫu" }).click();
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    /\/embed\/sandbox\//
  );
  await expect(answer).toHaveValue("");
  await answer.fill("Preview only.");
  await frame.getByRole("button", { name: "Grade answer" }).click();
  await expect(frame.getByRole("status")).toContainText("Mock result");
  await submitAndRetry(frame);
  await expect(answer).toHaveValue("");
  expect(calls).toEqual([]);

  await page.getByLabel("Mã bài tập").fill(exerciseId);
  await page.getByRole("button", { name: "Mở lại theo mã" }).click();
  await expect(
    frame.getByRole("heading", { name: "Write a short answer." })
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    /\/embed\/production\//
  );
  await checkClearingKey(page);
});

async function checkClearingKey(page: Page) {
  const frame = page.frameLocator("iframe");
  const answer = frame.getByRole("textbox");
  const key = page.getByLabel("Mã API");
  const dialog = page.getByRole("alertdialog");
  await answer.fill("Reopened draft.");
  const calls = watchPracticeRoutes(page);
  await key.clear();
  await dialog.getByRole("button", { name: "Hủy" }).click();
  await expect(key).toBeFocused();
  await expect(key).toHaveValue(productionKey);
  await expect(answer).toHaveValue("Reopened draft.");
  await key.clear();
  await dialog.getByRole("button", { name: "Đổi mã API" }).click();
  await expect(key).toHaveValue("");
  await expect(page.getByLabel("Dạng bài mẫu")).toHaveValue(
    "multiple_choice_single"
  );
  await expect(frame.getByRole("radio").first()).toBeVisible();
  expect(calls).toEqual([]);
}

test("a delayed saved exercise cannot replace the selected preview", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Tạo hoặc mở lại" }).click();
  await expect(page.getByRole("status")).toContainText(
    `Mã bài tập: ${exerciseId}`
  );
  await page.reload();
  await waitForHydration(page);
  const saved = `**/app/api/demo/writing-practice/exercises/${exerciseId}`;
  const selector = page.getByLabel("Dạng bài mẫu");
  await page.route(saved, async (route) => {
    const response = await route.fetch();
    await selector.selectOption("gap_filling");
    await route.fulfill({ response });
  });
  const recovered = page.waitForResponse(saved);
  await page.getByLabel("Mã API").fill(apiKey);
  const response = await recovered;
  expect(response.ok()).toBe(true);
  await response.finished();
  const calls = watchPracticeRoutes(page);
  const frame = page.frameLocator("iframe");
  await frame.locator("input[type=text]").fill("from");
  await submitAndRetry(frame);
  await expect(selector).toHaveValue("gap_filling");
  expect(calls).toEqual([]);
});

test("the demo catalog links to the Writing practice page", async ({
  page,
}) => {
  await page.goto("/app/demo");
  await page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Luyện tập Writing" }) })
    .getByRole("link", { name: "Mở demo" })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Luyện tập IELTS Writing" })
  ).toBeVisible();
});
