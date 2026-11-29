import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration";

const trialKey = `aihub_sandbox_${"T".repeat(43)}`;
const boundUser = "00000000-0000-4000-8000-000000000001";
const issueRoute = "**/app/api/demo/key/trial";
const gradeRoute = "**/app/api/demo/scoring/grade";
const trialButton = "Lấy mã API dùng thử";

test("Writing trial is opt-in, binds the request and its direct cURL, and keeps retry IDs stable", async ({
  page,
  context,
}) => {
  let grants = 0;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(issueRoute, async (route) => {
    grants++;
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toBeNull();
    await route.fulfill({
      status: 201,
      json: {
        data: {
          api_key: trialKey,
          user_id: boundUser,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        },
        meta: { request_id: "req_trial" },
      },
    });
  });
  const submissions: { id: string; essay: string }[] = [];
  await page.route(gradeRoute, async (route) => {
    const request = route.request();
    const headers = request.headers();
    expect(headers["x-demo-api-key"]).toBe(trialKey);
    expect(headers["x-demo-user-identity"]).toBe(boundUser);
    expect(headers["x-demo-environment"]).toBe("sandbox");
    expect(headers["x-demo-writing-version"]).toBe("2");
    expect(request.postDataJSON().task).toBe(2);
    submissions.push({
      id: headers["idempotency-key"],
      essay: request.postDataJSON().essay,
    });
    if (submissions.length === 1) {
      await route.fulfill({
        status: 503,
        json: {
          error: { code: "AI_SERVICE_UNAVAILABLE", message: "Unavailable" },
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        data: {
          overall_band: 6.5,
          overall_assessment: {
            summary: {
              overall: "A clear position.",
              detail: ["Add evidence."],
              cta: "Revise paragraph 2.",
            },
            progress: {
              status: "",
              error_recur: [],
              error_impro: [],
              error_new: [],
            },
          },
          criteria: [
            "task_response",
            "coherence_cohesion",
            "lexical_resource",
            "grammatical_range_accuracy",
          ].map((id) => ({
            id,
            band: 6.5,
            band_reason: "A clear position.",
            strengths: [],
            areas_for_improvement: [],
            errors: [],
            suggestions: [],
            feedback_detail: [],
          })),
          error_priority: [],
          data_micro: {},
        },
        meta: { request_id: "req_writing_v2" },
      },
    });
  });

  await page.goto("/app/demo/scoring");
  await waitForHydration(page);
  expect(grants).toBe(0);
  await page.getByRole("button", { name: trialButton }).click();
  await expect(page.getByTestId("tab-task-2")).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(page.getByTestId("tab-task-1")).toHaveCount(0);
  await expect(
    page.getByLabel("Declared User ID (X-User-Identity)")
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Tiếp tục đến bài làm" }).click();
  await page.getByRole("button", { name: "Xem bước chấm" }).click();
  await expect(page.locator("body")).not.toContainText(trialKey);
  await page
    .getByRole("button", { name: "Sao chép lệnh cURL Sandbox" })
    .click();
  await expect(page.getByText(/Đã sao chép lệnh cURL/)).toBeVisible();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain(
    "https://sandbox.aihubproduction.com/v2/ielts/writing/task2/grade"
  );
  expect(curl).toContain(`X-API-Key: ${trialKey}`);
  expect(curl).toContain(`X-User-Identity: ${boundUser}`);
  const gradeButton = page.getByTestId("button-grade");
  await gradeButton.click();
  await expect(page.locator(".demo-error")).toContainText(
    "Hiện chưa thể hoàn tất yêu cầu"
  );
  await expect(
    page.getByRole("button", { name: "Dùng mã API của bạn" })
  ).toBeVisible();
  await page.getByRole("button", { name: "Sửa bài" }).click();
  await page.getByRole("button", { name: "Quay lại đề" }).click();
  await page.getByRole("button", { name: "Tiếp tục đến bài làm" }).click();
  await page.getByRole("button", { name: "Xem bước chấm" }).click();
  await gradeButton.click();
  await expect(page.getByTestId("scoring-report")).toContainText(
    "Revise paragraph 2."
  );
  expect(submissions[1]).toEqual(submissions[0]);
  expect(curl).toContain(`Idempotency-Key: ${submissions[0].id}`);

  await page.getByRole("button", { name: "Sửa bài" }).click();
  await page
    .getByTestId("input-essay")
    .fill("The submission now has a different body.");
  await page.getByRole("button", { name: "Xem bước chấm" }).click();
  await gradeButton.click();
  await expect(page.getByTestId("scoring-report")).toBeVisible();
  expect(submissions[2].id).not.toBe(submissions[0].id);
  expect(grants).toBe(1);

  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true })
    )
  );
  await expect(page.getByRole("button", { name: trialButton })).toBeEnabled();
  await expect(page.getByTestId("scoring-report")).toHaveCount(0);
});

test("Writing trial discards a grant that arrives after a cross-tab logout", async ({
  page,
}) => {
  await page.route(issueRoute, async (route) => {
    await page.evaluate(() =>
      window.dispatchEvent(new StorageEvent("storage", { key: "aihub:logout" }))
    );
    await route.fulfill({
      status: 201,
      json: {
        data: {
          api_key: trialKey,
          user_id: boundUser,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    });
  });
  await page.goto("/app/demo/scoring");
  await waitForHydration(page);
  const button = page.getByRole("button", { name: trialButton, exact: true });
  await button.click();
  await expect(button).toBeEnabled();
  await expect(page.getByTestId("tab-task-2")).toHaveCount(0);
});

test("Writing trial failures leave the sample and supplied-key flows available", async ({
  page,
}) => {
  await page.route(issueRoute, (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: {
          code: "IDENTITY_PROVIDER_UNAVAILABLE",
          message: "Unavailable",
        },
      },
    })
  );
  await page.goto("/app/demo/scoring");
  await waitForHydration(page);
  await page.getByRole("button", { name: trialButton }).click();
  await expect(page.locator(".demo-error")).toContainText(
    "Hiện chưa thể cấp mã API dùng thử"
  );
  await expect(page.getByLabel("Mã API (không bắt buộc)")).toBeEnabled();
  await page.getByRole("button", { name: "Xem bài mẫu" }).click();
  await expect(page.getByTestId("tab-task-1")).toBeVisible();
  await expect(page.getByTestId("tab-task-2")).toBeVisible();
});

for (const outcome of [
  {
    code: "UNAUTHORIZED",
    status: 401,
    message: "đã hết hạn hoặc không còn hiệu lực",
  },
  { code: "QUOTA_EXCEEDED", status: 429, message: "đã hết lượt chấm" },
  { code: "FORBIDDEN", status: 403, message: "đang tạm dừng" },
  {
    code: "IDENTITY_PROVIDER_UNAVAILABLE",
    status: 503,
    message: "đang tạm dừng",
  },
  {
    code: "DATABASE_UNAVAILABLE",
    status: 503,
    message: "Yêu cầu bị AIHUB từ chối.",
    allowRetry: true,
  },
  {
    code: "AI_SERVICE_TIMEOUT",
    status: 504,
    message: "Yêu cầu mất quá lâu.",
    allowRetry: true,
  },
]) {
  test(`Writing trial offers alternatives after ${outcome.code}`, async ({
    page,
  }) => {
    await page.route(issueRoute, (route) =>
      route.fulfill({
        status: 201,
        json: {
          data: {
            api_key: trialKey,
            user_id: boundUser,
            expires_at: new Date(Date.now() + 60_000).toISOString(),
          },
        },
      })
    );
    await page.route(gradeRoute, (route) =>
      route.fulfill({
        status: outcome.status,
        json: { error: { code: outcome.code, message: "AIHUB declined" } },
      })
    );
    await page.goto("/app/demo/scoring");
    await waitForHydration(page);
    await page.getByRole("button", { name: trialButton }).click();
    await page.getByRole("button", { name: "Tiếp tục đến bài làm" }).click();
    await page.getByRole("button", { name: "Xem bước chấm" }).click();
    await page.getByTestId("button-grade").click();
    await expect(page.locator(".demo-error")).toContainText(outcome.message);
    if (outcome.allowRetry) {
      await expect(page.getByTestId("button-grade")).toBeEnabled();
    } else {
      await expect(page.getByTestId("button-grade")).toBeDisabled();
    }
    await expect(
      page.getByRole("button", { name: "Xem bài mẫu" })
    ).toBeEnabled();
    await page.getByRole("button", { name: "Dùng mã API của bạn" }).click();
    await expect(page.getByLabel("Mã API (không bắt buộc)")).toBeEnabled();
  });
}
