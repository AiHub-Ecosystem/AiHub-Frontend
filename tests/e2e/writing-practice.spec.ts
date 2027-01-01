import { expect, test, type Page } from "@playwright/test";

import { waitForHydration } from "./hydration";
import {
  apiKey,
  confirmLeaving,
  exerciseId,
  mockUrl,
  openDemo,
  openSavedControls,
  practiceRequests,
  productionKey,
  watchPracticeRoutes,
} from "./writing-practice";

const appUrl = "http://127.0.0.1:3100";
const secondAppUrl = "http://127.0.0.1:3105";
const longExerciseId = "323e4567-e89b-42d3-a456-426614174000";
const microExerciseId = "423e4567-e89b-42d3-a456-426614174000";

/**
 * Records every URL the browser requests, the frame's included, and every BFF
 * answer, so a test can prove nothing went to AIHUB and no key came back.
 */
function watchBrowser(page: Page) {
  const urls: string[] = [];
  const answers: Promise<string>[] = [];
  page.on("request", (item) => urls.push(item.url()));
  page.on("response", (response) => {
    if (response.url().includes("/app/api/demo/writing-practice/"))
      answers.push(response.text().catch(() => ""));
  });
  return {
    async expectPrivate() {
      expect(
        urls.filter(
          (url) => !url.startsWith("data:") && !url.startsWith(`${appUrl}/`)
        )
      ).toEqual([]);
      const text = (await Promise.all(answers)).join("\n");
      expect(text).toContain("question_text");
      for (const secret of [
        "E2E SAMPLE ANSWER",
        "E2E RUBRIC",
        "E2E EXPLANATION",
        '"correct"',
        '"explanation"',
        mockUrl,
      ])
        expect(text).not.toContain(secret);
    },
  };
}

test("create, grade, submit, reload and reopen keep the BFF's own session and keys", async ({
  page,
  request,
}) => {
  await openDemo(page);
  const readRequests = () => practiceRequests(request);
  const before = (await readRequests()).length;

  await page.getByRole("button", { name: "Tạo hoặc mở lại" }).click();
  await expect(page.getByRole("status")).toContainText(
    `Mã bài tập: ${exerciseId}`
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
  // Changing the answer after grading leaves the submitted attempt unverified.
  await expect(frame.getByRole("status")).toHaveCount(1);
  await expect(frame.locator("#notice")).toBeHidden();
  await expect(frame.getByRole("status")).toContainText("Status: unverified");
  await expect(frame.locator(".score-ring")).toHaveCount(0);

  // Reload: the BFF keeps the session and the replay results, so the page
  // recovers, reopens the stored exercise, and never dispatches again.
  await page.reload();
  await waitForHydration(page);
  // The key is memory-only by design, so the visitor re-enters it.
  await page.getByLabel("Mã API").fill(apiKey);
  await expect(page.getByRole("status")).toContainText(
    `Đã mở lại bài ${exerciseId}`
  );
  await openSavedControls(page);
  await page.getByRole("button", { name: "Tạo hoặc mở lại" }).click();
  await confirmLeaving(page, "Tạo bài");
  await expect(page.getByRole("status")).toContainText(
    `Mã bài tập: ${exerciseId}`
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

test("every session exercise type runs through this site's own origin", async ({
  page,
}) => {
  const browser = watchBrowser(page);
  await openDemo(page);
  const frame = page.frameLocator("iframe");
  // The mock's index order: short_writing, then the six objective types.
  for (let index = 1; index <= 7; index += 1) {
    const id = exerciseId.replace(/0$/, String(index - 1));
    await page.getByLabel("Số thứ tự bài").fill(String(index));
    await page.getByRole("button", { name: "Tạo hoặc mở lại" }).click();
    if (index > 1) await confirmLeaving(page, "Tạo bài");
    await expect(page.getByRole("status")).toContainText(`Mã bài tập: ${id}`);
    await expect(
      frame.getByRole("heading", { name: "Question 1", exact: true })
    ).toBeVisible();
    await expect(frame.getByRole("status")).toBeHidden();
    await expect(frame.getByText("Attempt history")).toBeHidden();
    if (index === 1) {
      await frame
        .getByRole("textbox", { name: "Answer for question 1" })
        .fill("Short summary answer.");
      await frame.getByRole("button", { name: "Grade answer" }).click();
      await expect(frame.getByRole("status")).toContainText("Score: 9");
    }
    await frame.getByRole("button", { name: "Submit attempt" }).click();
    await expect(frame.getByRole("status")).toHaveCount(1);
    await expect(frame.locator("#notice")).toBeHidden();
    await expect(frame.getByRole("status")).toContainText(
      index === 1
        ? "Your writing scored 9/10"
        : "You answered 2/2 questions correctly"
    );
  }
  await browser.expectPrivate();
});

test("live exercise types create retained micro exercises independently from preview", async ({
  page,
  request,
}) => {
  const browser = watchBrowser(page);
  const samples = [
    ["multiple_choice_single", "Trắc nghiệm một đáp án", "input[type=radio]"],
    [
      "multiple_choice_multiple",
      "Trắc nghiệm nhiều đáp án",
      "input[type=checkbox]",
    ],
    ["choose_from_list", "Chọn từ danh sách", "[role=combobox]"],
    ["gap_filling", "Điền vào chỗ trống", "input[type=text]"],
    ["annotation", "Đánh dấu trong câu", ".annotation-text button"],
    ["reorder", "Sắp xếp lại thứ tự", ".reorder-pool-source button"],
    ["short_writing", "Viết ngắn", "textarea[maxlength='1500']"],
  ] as const;
  await openDemo(page);
  await page.getByLabel("Dạng bài mẫu").selectOption("long_writing");
  const liveType = page.getByLabel("Dạng bài cần tạo");
  await expect(liveType.locator("option:enabled")).toHaveCount(8);
  await expect(page.getByText("Các lỗi cần luyện")).toHaveCount(0);
  await liveType.selectOption("long_writing");
  await expect(page.getByText("Các lỗi cần luyện")).toBeVisible();
  await liveType.selectOption("multiple_choice_single");
  await expect(page.getByLabel("Dạng bài mẫu")).toHaveValue("long_writing");

  const before = (await practiceRequests(request)).length;
  const frame = page.frameLocator("iframe");
  for (const [index, [type, label, control]] of samples.entries()) {
    await liveType.selectOption(type);
    const create = page.getByRole("button", {
      name: `Tạo bài “${label}”`,
    });
    await create.click();
    if (index > 0) {
      await confirmLeaving(page, "Tạo bài");
    }
    await expect(page.getByRole("status")).toContainText(microExerciseId);
    await expect(frame.locator(control).first()).toBeVisible();
  }

  const sent = (await practiceRequests(request)).slice(before);
  const creates = sent.filter(
    (item) =>
      item.method === "POST" && item.path.endsWith("/micro-exercises/retained")
  );
  expect(creates).toHaveLength(samples.length);
  expect(creates.map((item) => item.body?.exercise_type)).toEqual(
    samples.map(([type]) => type)
  );
  expect(new Set(creates.map((item) => item.idempotencyKey)).size).toBe(
    samples.length
  );

  const answer = frame.getByRole("textbox", { name: "Answer for question 1" });
  await answer.fill("A concise practice answer.");
  await frame.getByRole("button", { name: "Grade answer" }).click();
  await expect(frame.getByRole("status")).toContainText("Score: 9");
  await frame.getByRole("button", { name: "Submit attempt" }).click();
  await expect(frame.getByRole("status")).toContainText(
    "Your writing scored 9/10"
  );

  await page.reload();
  await waitForHydration(page);
  await page.getByLabel("Mã API").fill(apiKey);
  await expect(page.getByRole("status")).toContainText(
    `Đã mở lại bài ${microExerciseId}.`
  );
  await expect(
    frame.getByRole("region", { name: "Attempt history" })
  ).toHaveCount(0);
  const reopenedPaths = (await practiceRequests(request)).map(
    (item) => item.path
  );
  expect(reopenedPaths).toContain(
    `/v2/ielts/writing/micro-exercises/${microExerciseId}`
  );
  expect(reopenedPaths).toContain(
    `/v2/ielts/writing/practice-exercises/${microExerciseId}/attempts`
  );
  await browser.expectPrivate();
});

test("a failed live create says so and keeps the open exercise", async ({
  page,
}) => {
  const calls = watchPracticeRoutes(page);
  await openDemo(page);
  const status = page.getByRole("status");
  const create = page.getByRole("button", {
    name: "Tạo bài “Trắc nghiệm một đáp án”",
  });
  const choice = page
    .frameLocator("iframe")
    .locator("input[type=radio]")
    .first();
  const heading = page.getByRole("heading", { name: "Bài tập", exact: true });
  await create.scrollIntoViewIfNeeded();
  await expect(heading).not.toBeInViewport();
  await expect(create).toHaveAccessibleDescription(
    "Bài mới sẽ mở trong khung Bài tập ở đầu trang."
  );
  await create.click();
  await expect(status).toContainText(microExerciseId);
  // The exercise opens above the controls, so the page moves to it.
  await expect(heading).toBeFocused();
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Bài thật", { exact: true })).toBeVisible();
  // The sample list has no choice now, so the page names the open exercise.
  await expect(heading.locator("..")).toContainText("Trắc nghiệm một đáp án");
  await expect(
    page.getByLabel("Dạng bài mẫu").locator("option:checked")
  ).toHaveText("Chọn để chuyển sang bài mẫu");
  await choice.check();

  let fail = () => {};
  const held = new Promise<void>((resolve) => (fail = resolve));
  await page.route(
    "**/demo/writing-practice/micro-exercises",
    async (route) => {
      await held;
      await route.fulfill({
        status: 503,
        json: { error: { code: "AI_SERVICE_UNAVAILABLE", retryable: true } },
      });
    }
  );
  const before = calls.length;
  await create.click();
  await confirmLeaving(page, "Tạo bài");
  await expect(status).toContainText("Đang tạo bài…");
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(choice).toBeChecked();

  fail();
  await expect(status).toContainText(
    "Không tạo được bài: Dịch vụ đang bận hoặc tạm gián đoạn. (AI_SERVICE_UNAVAILABLE)"
  );
  // The message shows beside the button, where the visitor still is.
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(choice).toBeChecked();
  // No recovery runs behind the message, so nothing can replace it.
  expect(calls.slice(before)).toHaveLength(1);
});

test("nothing closes a live exercise without asking", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("Dạng bài cần tạo").selectOption("short_writing");
  await page.getByRole("button", { name: "Tạo bài “Viết ngắn”" }).click();
  const answer = page.frameLocator("iframe").getByRole("textbox");
  await answer.fill("Keep this draft.");
  const user = page.getByLabel("Mã người dùng");
  const userIdentity = await user.inputValue();
  const dialog = page.getByRole("alertdialog");
  await page.getByLabel("Mã bài tập").fill(exerciseId);

  const calls = watchPracticeRoutes(page);
  for (const leave of [
    () => page.getByLabel("Mã API").press("x"),
    () => user.press("x"),
    () => page.getByRole("button", { name: "Tạo hoặc mở lại" }).click(),
    () => page.getByRole("button", { name: "Mở lại theo mã" }).click(),
  ]) {
    await leave();
    await dialog.getByRole("button", { name: "Hủy" }).click();
    await expect(dialog).toBeHidden();
    await expect(answer).toHaveValue("Keep this draft.");
  }
  await expect(page.getByLabel("Mã API")).toHaveValue(apiKey);
  await expect(user).toHaveValue(userIdentity);
  expect(calls).toEqual([]);

  await user.press("x");
  await confirmLeaving(page, "Đổi mã người dùng");
  await expect(user).not.toHaveValue(userIdentity);
  await expect(page.getByText("Bài mẫu", { exact: true })).toBeVisible();
});

test("an exercise being created cannot be dropped by another choice", async ({
  page,
}) => {
  await openDemo(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "**/demo/writing-practice/micro-exercises",
    async (route) => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    }
  );
  await page.getByRole("button", { name: /^Tạo bài “/ }).click();
  const choices = ["Dạng bài mẫu", "Mã API", "Mã người dùng"];
  for (const label of choices)
    await expect(page.getByLabel(label)).toBeDisabled();
  release();
  await expect(page.getByRole("status")).toContainText(microExerciseId);
  for (const label of choices)
    await expect(page.getByLabel(label)).toBeEnabled();
});

test("entering a key keeps the sample and asks for its session once", async ({
  page,
}) => {
  await page.goto("/app/demo/writing-practice");
  await waitForHydration(page);
  const choice = page
    .frameLocator("iframe")
    .locator("input[type=radio]")
    .nth(1);
  await choice.check();
  await expect(page.getByText("“Grade answer”")).toHaveCount(0);
  const calls = watchPracticeRoutes(page);
  await page.getByLabel("Mã API").pressSequentially(apiKey);
  await expect.poll(() => calls.length).toBe(1);
  await expect(choice).toBeChecked();
  await page.getByLabel("Dạng bài mẫu").selectOption("short_writing");
  await expect(page.getByText("“Grade answer”")).toBeVisible();
});

test("missing details and a lost connection are explained", async ({
  page,
}) => {
  await openDemo(page);
  const session = page.getByRole("button", { name: "Tạo hoặc mở lại" });
  const create = page.getByRole("button", { name: /^Tạo bài “/ });
  // The session has its own fixed plan, whatever the form above says.
  await expect(
    page.getByText(/Phiên này luôn dùng Task 2, chủ đề Environment/)
  ).toBeVisible();
  for (const index of ["", "0", "1.5"]) {
    await page.getByLabel("Số thứ tự bài").fill(index);
    await expect(session).toBeDisabled();
  }
  await page.getByLabel("Số thứ tự bài").fill("2");
  await expect(session).toBeEnabled();

  const user = page.getByLabel("Mã người dùng");
  for (const identity of ["", "học viên"]) {
    await user.fill(identity);
    await expect(create).toBeDisabled();
    await expect(create).toHaveAccessibleDescription(/Hãy nhập mã người dùng/);
  }
  await user.fill("learner-1");
  await page.route("**/demo/writing-practice/micro-exercises", (route) =>
    route.abort()
  );
  await create.click();
  await expect(page.getByRole("status")).toHaveText(
    "Không tạo được bài: Không gửi được yêu cầu. Hãy kiểm tra kết nối mạng. (NETWORK_ERROR) Bạn có thể thử lại."
  );
});

test("a standalone Long Writing exercise is created, graded, submitted and reopened", async ({
  page,
  request,
  browser: chromium,
}) => {
  const browser = watchBrowser(page);
  await openDemo(page);
  await page.getByLabel("Dạng bài cần tạo").selectOption("long_writing");
  const before = (await practiceRequests(request)).length;

  await page.getByLabel("Task Writing").selectOption("1");
  const create = page.getByRole("button", {
    name: "Tạo bài “Viết dài”",
  });
  await page.getByLabel("Chọn từ chưa phù hợp").check();
  await expect(create).toBeDisabled();
  await page.getByLabel("Chủ ngữ và động từ không hòa hợp").check();
  await create.click();
  await expect(page.getByRole("status")).toContainText(
    `Mã bài tập: ${longExerciseId}`
  );

  const frame = page.frameLocator("iframe");
  await expect(
    frame.getByRole("heading", { name: "Write one body paragraph." })
  ).toBeVisible();
  await expect(frame.getByText("No attempts yet.")).toBeVisible();
  // The chart is loaded, not merely present: the frame's policy allows images
  // from this origin only.
  await expect
    .poll(() =>
      frame
        .locator("img")
        .evaluate((image) => (image as HTMLImageElement).naturalWidth)
    )
    .toBeGreaterThan(0);

  const first = frame.getByRole("textbox", { name: "Answer for question 1" });
  const longAnswer = "a".repeat(4000);
  await first.fill(longAnswer);
  await frame.getByRole("button", { name: "Grade answer" }).first().click();
  await expect(frame.getByRole("status")).toContainText("Score: 9");
  await frame.getByRole("button", { name: "Submit attempt" }).click();
  const history = frame.getByRole("region", { name: "Attempt history" });
  await expect(history.getByRole("listitem")).toHaveText([
    /Status: unverified$/,
  ]);

  await frame.getByRole("button", { name: "Retry" }).click();
  await expect(first).toHaveValue("");
  await first.fill(longAnswer);
  await frame
    .getByRole("textbox", { name: "Answer for question 2" })
    .fill("Second paragraph.");
  await frame.getByRole("button", { name: "Grade answer" }).last().click();
  await expect(frame.getByRole("status")).toContainText("Score: 9");
  await frame.getByRole("button", { name: "Submit attempt" }).click();
  const bothAttempts = [
    /Status: verified · Average score: 9$/,
    /Status: unverified$/,
  ];
  await expect(history.getByRole("listitem")).toHaveText(bothAttempts);

  const sent = (await practiceRequests(request)).slice(before);
  expect(sent.map((item) => item.path)).toEqual([
    "/v2/ielts/writing/long-writing-exercises",
    `/v2/ielts/writing/practice-exercises/${longExerciseId}/grades`,
    `/v2/ielts/writing/practice-exercises/${longExerciseId}/attempts`,
    `/v2/ielts/writing/practice-exercises/${longExerciseId}/grades`,
    `/v2/ielts/writing/practice-exercises/${longExerciseId}/attempts`,
  ]);
  expect(new Set(sent.map((item) => item.idempotencyKey)).size).toBe(5);
  expect(sent[0]!.body).toMatchObject({
    writing_task: 1,
    errors: [{ error_code: "LR03" }, { error_code: "GRA02" }],
  });
  expect(sent[1]!.body).toEqual({ question_no: 1, user_answer: longAnswer });

  // Replacing the iframe with a local sample leaves both stored attempts intact.
  await page.getByLabel("Dạng bài mẫu").selectOption("long_writing");
  await page.getByRole("button", { name: "Mở bài mẫu" }).click();
  await expect(history).toContainText("No attempts yet.");
  await frame.getByRole("button", { name: "Submit attempt" }).click();
  await expect(frame.getByRole("status")).toContainText("Mock result");
  await expect(history).toContainText("No attempts yet.");

  // Reload: the same exercise and its history come back, with no new dispatch.
  await page.reload();
  await waitForHydration(page);
  await page.getByLabel("Mã API").fill(apiKey);
  await expect(page.getByRole("status")).toContainText(
    `Đã mở lại bài ${longExerciseId} (2 lượt làm)`
  );
  await expect(history.getByRole("listitem")).toHaveText(bothAttempts);
  await browser.expectPrivate();

  // Another browser holds no session, so the learner reopens by exercise ID.
  const context = await chromium.newContext({ baseURL: appUrl });
  const otherPage = await context.newPage();
  await openDemo(otherPage);
  await otherPage.getByLabel("Mã bài tập").fill(longExerciseId);
  await otherPage.getByRole("button", { name: "Mở lại theo mã" }).click();
  await expect(
    otherPage
      .frameLocator("iframe")
      .getByRole("region", { name: "Attempt history" })
      .getByRole("listitem")
  ).toHaveText(bothAttempts);
  await context.close();
});

test("an unavailable Production embed keeps live controls disabled", async ({
  page,
}) => {
  await openDemo(page, secondAppUrl);
  await page.getByLabel("Dạng bài mẫu").selectOption("long_writing");
  await page.getByLabel("Dạng bài cần tạo").selectOption("long_writing");
  const create = page.getByRole("button", {
    name: "Tạo bài “Viết dài”",
  });
  await page.getByLabel("Triển khai ý và dẫn chứng còn yếu").check();
  await page.getByLabel("Chọn từ chưa phù hợp").check();
  await page.getByLabel("Mã bài tập").fill(longExerciseId);
  await expect(create).toBeEnabled();

  // The second instance has a Sandbox embed id only.
  const calls = watchPracticeRoutes(page);
  await page.getByLabel("Mã API").fill(productionKey);
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    /\/embed\/sandbox\//
  );
  await expect(create).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Tạo hoặc mở lại" })
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Mở lại theo mã" })
  ).toBeDisabled();
  expect(calls).toEqual([]);
});

test("a Production key sends nothing until its charges are confirmed", async ({
  page,
}) => {
  await openDemo(page);
  const create = page.getByRole("button", { name: "Tạo hoặc mở lại" });
  const confirm = page.getByRole("checkbox", { name: /phát sinh chi phí/ });
  const frame = page.frameLocator("iframe");
  await expect(confirm).toHaveCount(0);
  await create.click();
  await expect(frame.getByRole("button", { name: /submit/i })).toBeVisible();

  const environments: (string | undefined)[] = [];
  page.on("request", (item) => {
    if (item.url().includes("/app/api/demo/writing-practice/"))
      environments.push(item.headers()["x-demo-environment"]);
  });
  await page.getByLabel("Mã API").fill(productionKey);
  await confirmLeaving(page, "Đổi mã API");
  await expect(
    page.getByText("Hãy xác nhận chi phí Production").first()
  ).toBeVisible();
  // The Sandbox exercise closes, and a local sample takes its place.
  await expect(frame.locator("input[type=radio]").first()).toBeVisible();
  await expect(create).toBeDisabled();
  expect(environments).toEqual([]);

  await confirm.check();
  // The Sandbox exercise must not come back under the Production key.
  await expect.poll(() => environments.length).toBe(1);
  await expect(frame.locator("input[type=radio]").first()).toBeVisible();
  await create.click();
  await expect(page.getByText("Bài thật", { exact: true })).toBeVisible();
  await expect(frame.getByRole("button", { name: /submit/i })).toBeVisible();
  expect(new Set(environments)).toEqual(new Set(["production"]));

  await page.getByLabel("Mã API").fill(`${productionKey}_2`);
  await confirmLeaving(page, "Đổi mã API");
  await expect(confirm).not.toBeChecked();
  await expect(create).toBeDisabled();
});

test("the proxied iframe keeps AIHUB's frame policy", async ({ request }) => {
  const entry = `/app/embed/sandbox/writing-micro/v1/index.html`;
  const allowed = await request.get(
    `${entry}?parent=${encodeURIComponent(appUrl)}`
  );
  expect(allowed.status()).toBe(200);
  expect(allowed.headers()["content-security-policy"]).toContain(
    `connect-src 'none'; frame-ancestors ${appUrl};`
  );
  expect(allowed.headers()["x-frame-options"]).toBeUndefined();
  expect(allowed.headers()["x-content-type-options"]).toBe("nosniff");

  const foreign = await request.get(
    `${entry}?parent=${encodeURIComponent("https://evil.example")}`
  );
  expect(foreign.status()).toBe(404);
  // Every other page still refuses to be framed.
  const page = await request.get("/app/demo/writing-practice");
  expect(page.headers()["x-frame-options"]).toBe("DENY");
  expect(page.headers()["content-security-policy"]).toBe(
    "frame-ancestors 'none'"
  );
});
