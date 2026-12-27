import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { waitForHydration } from "./hydration";

const mockUrl = "http://127.0.0.1:3101";
const password = "correct horse battery staple";
const disabledIdentityCopy =
  "EduAI đã tạm vô hiệu hóa identity configuration này. Organization hiện dùng Declared User ID, nghĩa là bất kỳ ai có API key của Organization đều có thể gửi yêu cầu dưới ID của bất kỳ người dùng nào mà không cần chữ ký. Lưu không khôi phục xác minh chữ ký; chỉ EduAI có thể kích hoạt lại.";
const identityReadinessTitle = "Xác thực có chữ ký là tùy chọn";
/** The overview's identity card carries the one-sentence form of the note. */
const identityReadinessSummary =
  "Đang dùng Declared User ID: vẫn chấm được, nhưng ai có API key cũng gửi được yêu cầu dưới ID của End-User bất kỳ.";
type RosterItem = {
  organization_id: string;
  name: string;
  status: string;
  entitlements: string[];
  membership: { role: string };
  members: { username: string; role: string }[];
  identity_configured?: boolean;
};

async function setup(
  request: APIRequestContext,
  roster: RosterItem[] = [],
  options = {}
) {
  await request.post(`${mockUrl}/__test__/auth/reset`);
  await request.post(`${mockUrl}/__test__/organizations/config`, {
    data: { roster, ...options },
  });
}

async function identityConfigPuts(request: APIRequestContext) {
  const result = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((response) => response.json());
  return result.requests.filter(
    (entry: { method: string; path: string }) =>
      entry.method === "PUT" && entry.path === "identity-config"
  );
}

/** The Organization a Console page belongs to, as its breadcrumb names it. */
function organizationCrumb(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByText(name, { exact: true });
}

async function signIn(page: Page) {
  await page.context().clearCookies();
  await page.goto("/app/login");
  await expect(page).toHaveURL(/\/app\/login(?:\?.*)?$/);
  await expect(page.getByLabel("Email")).toBeVisible();
  // ponytail: a click before hydration is silently lost; slower shards lose the race.
  await waitForHydration(page);
  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
}

/**
 * Opens the create-Organization dialog from the Organizations list, once the
 * sign-in has landed there and the page has hydrated: a click before either is
 * lost, and the dialog never opens.
 */
async function openCreationForm(page: Page) {
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await waitForHydration(page);
  await page.getByRole("button", { name: "Tạo Organization" }).click();
  const acceptance = page.getByRole("checkbox");
  if (!(await acceptance.isChecked())) await acceptance.check();
}

const org = (
  id: string,
  name: string,
  role = "owner",
  status = "active"
): RosterItem => ({
  organization_id: id,
  name,
  status,
  entitlements: ["writing"],
  identity_configured: false,
  membership: { role },
  members: [{ username: "owner", role }],
});

test("an empty roster routes to the organizations list", async ({
  page,
  request,
}) => {
  await setup(request);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await expect(
    page.getByRole("heading", { name: "Organizations" })
  ).toBeVisible();
  await expect(page.getByText("Chưa có Organization production")).toBeVisible();
});

test("a suspended admin keeps the audit log", async ({ page, request }) => {
  await setup(request, [
    org("audit-suspended", "Audit Suspended", "admin", "suspended"),
  ]);
  await signIn(page);
  await page.goto("/app/console/orgs/audit-suspended/settings?tab=audit");
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
});

test("a new account can call the Playground in its Sandbox at once", async ({
  page,
  request,
}) => {
  await setup(request);
  await signIn(page);
  const first = page
    .getByRole("list", { name: "Organizations" })
    .getByRole("listitem")
    .first();
  await expect(first).toContainText("Sandbox");
  await expect(first).toContainText("Dữ liệu mẫu");
  await first.getByRole("link").click();
  await expect(page).toHaveURL(/\/console\/orgs\/org_sandbox$/);

  const rail = page.getByRole("navigation", { name: "Console" });
  await expect(rail.getByRole("link", { name: "Cài đặt" })).toHaveCount(0);
  await rail.getByRole("link", { name: "Playground" }).click();
  // Not intercepted: the Sandbox answers here without calling EduAI.
  await page.getByLabel("Sản phẩm").selectOption("cham-chua/writing");
  await expect(page.getByText("Dùng Sandbox key có sẵn")).toBeVisible();
  await page.getByRole("button", { name: "Gửi request" }).click();
  await expect(page.getByText("200 OK")).toBeVisible();
  await expect(page.getByText(/Chi phí: 0 đ/)).toBeVisible();
  await expect(
    page.locator("pre", { hasText: '"overall_band": 6.5' })
  ).toBeVisible();

  // The call just made can be found again by its request_id.
  await page.getByRole("link", { name: "Xem log" }).click();
  await expect(page).toHaveURL(/\/logs\?request_id=req_/);
  await expect(page.getByText("Đã tìm thấy 1 request.")).toBeVisible();
  const detail = page.getByRole("complementary", { name: "Chi tiết request" });
  await expect(detail).toContainText("POST /v2/ielts/writing/task2/grade");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);

  await rail.getByRole("link", { name: "API Keys" }).click();
  await expect(page.getByText("Dùng được ngay")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tạo API key", exact: true })
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Tạo Organization production" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Tạo Organization mới" })
  ).toBeVisible();
});

test("an owner can configure identity and manage API keys", async ({
  page,
  request,
}) => {
  const ownerOrg = org("owner-id", "Owner Org");
  await setup(request, [ownerOrg]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/owner-id$/);
  await expect(organizationCrumb(page, "Owner Org")).toBeVisible();
  // Identity setup is advanced and optional: it lives in Settings, not on the
  // first screen an owner sees.
  await expect(
    page.getByRole("button", { name: "Cấu hình identity" })
  ).toHaveCount(0);
  await expect(page.getByText(identityReadinessTitle)).toHaveCount(0);
  await page.goto("/app/console/orgs/owner-id/settings");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Cấu hình identity" }).click();
  const identityDialog = page.getByRole("dialog");
  await expect(identityDialog).toBeVisible();
  await expect(
    identityDialog.getByRole("textbox", { name: "JWKS URL" })
  ).toBeVisible();
  await expect(
    identityDialog.getByRole("link", { name: "Quản lý API keys" })
  ).toBeVisible();
  await identityDialog.getByRole("button", { name: "Đóng" }).click();
  await waitForHydration(page);
  const rail = page.getByRole("navigation", { name: "Console" });
  await rail.getByRole("link", { name: "API Keys" }).click();
  await expect(page).toHaveURL(/\/console\/orgs\/owner-id\/api-keys$/);
  await expect(organizationCrumb(page, "Owner Org")).toBeVisible();
  await expect(rail.getByRole("link", { name: "API Keys" })).toHaveAttribute(
    "aria-current",
    "page"
  );
});

test("an admin can open the API-key inventory", async ({ page, request }) => {
  await setup(request, [org("admin-id", "Admin Org", "admin")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/admin-id$/);
  await expect(organizationCrumb(page, "Admin Org")).toBeVisible();
  await waitForHydration(page);
  await page
    .getByRole("navigation", { name: "Console" })
    .getByRole("link", { name: "API Keys" })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/admin-id\/api-keys$/);
});

test("a member sees the roster without owner actions", async ({
  page,
  request,
}) => {
  await setup(request, [org("member-id", "Member Org", "member")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/member-id$/);
  await expect(page.getByText("Vai trò: Thành viên")).toBeVisible();
  await expect(page.getByRole("button", { name: "Đổi tên" })).toHaveCount(0);
  // Members read usage, but manage no keys or billing.
  const sections = page.getByRole("navigation", { name: "Console" });
  await expect(
    sections.getByRole("link", { name: "Usage", exact: true })
  ).toBeVisible();
  await expect(
    sections.getByRole("link", { name: "Logs", exact: true })
  ).toBeVisible();
  for (const name of ["API Keys", "Playground", "Billing & Credit"])
    await expect(sections.getByRole("link", { name })).toHaveCount(0);
});

test("an owner sees no invented usage, plan or invoice", async ({
  page,
  request,
}) => {
  await setup(request, [org("new-id", "New Org")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/new-id$/);
  await expect(
    page.getByRole("heading", { name: "Chưa có số liệu lượt gọi" })
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Growth");
  await expect(page.locator("body")).not.toContainText("25 lượt");

  await page.goto("/app/console/orgs/new-id/usage");
  await expect(
    page.getByRole("heading", { name: "Chưa có số liệu usage" })
  ).toBeVisible();

  await page.goto("/app/console/orgs/new-id/logs");
  await expect(
    page.getByRole("heading", { name: "Chưa có dữ liệu log" })
  ).toBeVisible();
  await expect(page.locator("main")).not.toContainText("req_");

  await page.goto("/app/console/orgs/new-id/billing");
  await expect(
    page.getByRole("heading", { name: "Chưa có hoá đơn" })
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Chưa mở bán gói" })
  ).toBeVisible();
  await expect(page.locator("main")).not.toContainText("₫");
  await expect(page.locator("body")).not.toContainText("Growth");
  await expect(page.locator("body")).not.toContainText("INV-");

  for (const hidden of ["quality", "webhooks"]) {
    const response = await page.goto(`/app/console/orgs/new-id/${hidden}`);
    expect(response?.status()).toBe(404);
  }
});

test("the Writing curl carries the key variable and a fresh idempotency key", async ({
  page,
  request,
}) => {
  await setup(request, [org("curl-id", "Curl Org")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/curl-id$/);
  await page.goto("/app/console/orgs/curl-id/ielts/cham-chua/writing");
  await waitForHydration(page);
  const curl = page.locator("pre", { hasText: "curl --request POST" });
  await expect(curl).toContainText(`X-API-Key: '"$API_KEY"`);
  const uuid = /Idempotency-Key: ([0-9a-f-]{36})'/;
  const first = (await curl.innerText()).match(uuid)?.[1];
  expect(first).toBeTruthy();
  await page.getByLabel("Body (JSON)").fill('{"essay":"changed"}');
  await expect(curl).toContainText('{"essay":"changed"}');
  expect((await curl.innerText()).match(uuid)?.[1]).not.toBe(first);
});

test("Speaking plays the sample in Sandbox and uploads a file in Production", async ({
  page,
  request,
}) => {
  await setup(request, [org("audio-id", "Audio Org")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/audio-id$/);
  await page.route("https://s3.wispace.app/**", (route) => route.abort());
  let sent = "";
  await page.route("**/app/api/playground/request", async (route) => {
    sent = route.request().postDataBuffer()?.toString("latin1") ?? "";
    await route.fulfill({
      json: {
        status: 200,
        statusText: "OK",
        elapsedMs: 1200,
        requestId: "req_01MA8YF8R032H8YJP4QWQQZ995",
        contentType: "application/json",
        body: '{"data":{"ok":true}}',
        truncated: false,
      },
    });
  });
  await page.goto("/app/console/orgs/audio-id/ielts/cham-chua/speaking");
  await waitForHydration(page);
  await expect(page.getByLabel("Nghe file audio mẫu")).toHaveAttribute(
    "src",
    /\/speaking-answers\/part-1\/.+\.webm$/
  );

  await page.getByRole("button", { name: "Production", exact: true }).click();
  await page.getByLabel("API key Production").fill("aihub_prod_test");
  const send = page.getByRole("button", { name: "Gửi request" });
  await expect(page.getByText("Chọn file audio để gửi.")).toBeVisible();
  await expect(send).toBeDisabled();
  const picker = page.getByLabel("Chọn file audio");
  await picker.setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(200, "a"),
  });
  await expect(page.getByText(/File phải là WAV/)).toBeVisible();
  await picker.setInputFiles({
    name: "my-answer.mp3",
    mimeType: "audio/mpeg",
    buffer: Buffer.alloc(200, "a"),
  });
  await expect(page.getByLabel("Nghe lại file đã chọn")).toBeVisible();
  await expect(page.locator("pre", { hasText: "curl" })).toContainText(
    "audio=@my-answer.mp3"
  );
  await page.getByLabel(/Tôi hiểu request này chạy trên Production/).check();
  await send.click();
  await expect(page.getByText("200 OK")).toBeVisible();
  expect(sent).toContain('name="audio"; filename="my-answer.mp3"');
  expect(sent).toContain('"environment":"production"');
});

test("the Speaking question list shows a card to listen to each question", async ({
  page,
  request,
}) => {
  await setup(request, [org("cards-id", "Cards Org")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/cards-id$/);
  await page.route("https://s3.wispace.app/**", (route) =>
    route.fulfill({ status: 403 })
  );
  // The test browser has no voices; keep what the page asks it to say.
  await page.addInitScript(() => {
    const spoken: string[] = [];
    Object.assign(window, { spoken });
    window.speechSynthesis.speak = (utterance) => {
      spoken.push(`${utterance.lang} ${utterance.text}`);
    };
  });
  const prompt = "Do you enjoy living in your city?";
  await page.route("**/app/api/playground/request", (route) =>
    route.fulfill({
      json: {
        status: 200,
        statusText: "OK",
        elapsedMs: 400,
        requestId: "req_01MA8YF8R032H8YJP4QWQQZ995",
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            part: 1,
            questions: [
              {
                question_id: "p1_city",
                part: 1,
                prompt_text: prompt,
                audio_url: "https://s3.wispace.app/a.webm?X-Amz-Expires=900",
              },
            ],
          },
        }),
        truncated: false,
      },
    })
  );
  await page.goto("/app/console/orgs/cards-id/ielts/kho-de/speaking");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Gửi request" }).click();
  const response = page.getByRole("region", { name: "Response", exact: true });
  await expect(response.getByRole("listitem")).toContainText(prompt);
  await response
    .getByRole("button", { name: `Đọc đề bằng giọng máy: ${prompt}` })
    .click();
  const stopReading = response.getByRole("button", {
    name: `Dừng đọc đề bằng giọng máy: ${prompt}`,
  });
  await expect(stopReading).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { spoken: string[] }).spoken
    )
  ).toEqual([`en-GB ${prompt}`]);
  // Playing the answer stops the reading, so the two never overlap.
  await response
    .getByRole("button", { name: `Nghe câu trả lời mẫu: ${prompt}` })
    .click();
  await expect(stopReading).toHaveCount(0);
  await expect(response.getByRole("alert")).toContainText(
    "Máy chủ audio từ chối link này"
  );
  await response.getByRole("button", { name: "JSON" }).click();
  await expect(response.locator("pre")).toContainText('"audio_url"');
});

test("Demo sends the request from an LMS screen and shows the result as one", async ({
  page,
}) => {
  await signIn(page);
  const base = "/app/console/orgs/org_sandbox/ielts";
  const region = (name: string) =>
    page.getByRole("region", { name, exact: true });
  const openDemo = async (path: string) => {
    await page.goto(`${base}/${path}`);
    await waitForHydration(page);
    await region("Code mẫu").getByRole("button", { name: "Demo" }).click();
  };
  const response = region("Response");

  // The essay typed on the screen is the one the code and the request carry.
  await openDemo("cham-chua/writing");
  const essay = "People who can build, repair and maintain matter.";
  await region("Code mẫu").getByLabel("Bài làm").fill(essay);
  await expect(page.getByLabel("Body (JSON)")).toHaveValue(
    new RegExp(essay, "u")
  );
  // Request leads back to the code, and Demo to the essay as it was left.
  const code = region("Code mẫu");
  await code.getByRole("button", { name: "Request", exact: true }).click();
  await expect(code.locator("pre")).toContainText(essay);
  await expect(code.getByLabel("Bài làm")).toHaveCount(0);
  await code.getByRole("button", { name: "Demo" }).click();
  await expect(code.getByLabel("Bài làm")).toHaveValue(essay);
  await region("Code mẫu").getByRole("button", { name: "Nộp bài" }).click();
  await expect(response.getByText("200 OK")).toBeVisible();
  await expect(response.getByText("Writing Score")).toBeVisible();
  await expect(response).toContainText(essay);
  await response
    .getByRole("button", { name: "Coherence & Cohesion", exact: true })
    .click();
  await expect(response.getByText("Faulty Paragraphing")).toBeVisible();
  await response.getByRole("button", { name: "JSON" }).click();
  await expect(response.locator("pre")).toContainText('"overall_band"');

  // A quiz is checked on the page, from the key in the response.
  await openDemo("bai-tap/writing");
  await page
    .getByLabel("Dạng bài tập")
    .selectOption({ label: "Trắc nghiệm một đáp án" });
  await page.getByRole("button", { name: "Tạo bài tập" }).click();
  await expect(response.getByText("200 OK")).toBeVisible();
  await response.getByRole("radio", { name: /^B/u }).first().check();
  await response.getByRole("button", { name: "Kiểm tra đáp án" }).click();
  await expect(response.getByText("Đúng 1/2 câu")).toBeVisible();

  // A written answer moves on to the grading endpoint, already filled in.
  await page.getByLabel("Dạng bài tập").selectOption({ label: "Viết ngắn" });
  await page.getByRole("button", { name: "Tạo bài tập" }).click();
  await response.getByLabel("Trả lời câu 1").fill("The number is growing.");
  await response
    .getByRole("button", { name: "Chuyển sang chấm câu này" })
    .click();
  await expect(page.getByLabel("Câu trả lời", { exact: true })).toHaveValue(
    "The number is growing."
  );
  await page.getByRole("button", { name: "Nộp câu trả lời" }).click();
  await expect(response.getByText("trên 10")).toBeVisible();

  // Opening a listed test leads to its exam room.
  await openDemo("kho-de/reading");
  await page.getByRole("button", { name: "Xem đề" }).click();
  await expect(response.getByText("200 OK")).toBeVisible();
  await expect(response.getByRole("button", { name: "Làm bài" })).toHaveCount(
    1
  );
  await response.getByRole("button", { name: "Làm bài" }).click();
  await expect(page.getByLabel("Mã đề")).toHaveValue(/^[12]$/u);
  await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
  await response.getByRole("radio", { name: "TRUE" }).check();
  await expect(response.getByText("Đã làm 1/1")).toBeVisible();
});

test("Demo keeps the request and response panels where they are", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/app/console/orgs/org_sandbox/ielts/cham-chua/writing");
  await waitForHydration(page);
  const code = page.getByRole("region", { name: "Code mẫu", exact: true });
  const response = page.getByRole("region", { name: "Response", exact: true });
  const frames = async () => [
    await code.boundingBox(),
    await response.boundingBox(),
  ];
  for (const width of [1440, 1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await code.getByRole("button", { name: "Request", exact: true }).click();
    const before = await frames();
    await code.getByRole("button", { name: "Demo" }).click();
    await expect(code.getByLabel("Bài làm")).toBeVisible();
    expect(await frames()).toEqual(before);
    // The send button stays in view however long the screen is.
    await expect(
      code.getByRole("button", { name: "Nộp bài" })
    ).toBeInViewport();
  }
  await page.setViewportSize({ width: 1440, height: 800 });
  const before = await frames();
  await code.getByRole("button", { name: "Nộp bài" }).click();
  await expect(response.getByText("200 OK")).toBeVisible();
  expect(await frames()).toEqual(before);
  await response.getByRole("button", { name: "JSON" }).click();
  expect(await frames()).toEqual(before);
});

test("the Playground runs /v2, Bài tập and Speaking included", async ({
  page,
  request,
}) => {
  await setup(request, [org("v2-id", "V2 Org")]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/v2-id$/);
  const sent: Record<string, unknown>[] = [];
  // The relay calls EduAI's real hosts, which no test may reach.
  await page.route("**/app/api/playground/request", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        status: 200,
        statusText: "OK",
        elapsedMs: 1200,
        requestId: "req_01MA8YF8R032H8YJP4QWQQZ995",
        contentType: "application/json",
        body: '{"data":{"ok":true}}',
        truncated: false,
      },
    });
  });

  for (const [path, endpoint] of [
    ["cham-chua/writing", "/v2/ielts/writing/task2/grade"],
    ["cham-chua/speaking", "/v2/ielts/speaking/questions/grade"],
    ["bai-tap/writing", "/v2/ielts/writing/micro-exercises"],
  ]) {
    await page.goto(`/app/console/orgs/v2-id/ielts/${path}`);
    await waitForHydration(page);
    await expect(
      page.locator("pre", { hasText: "curl --request POST" })
    ).toContainText(endpoint);
    await expect(page.locator("main")).not.toContainText("/v1/");
    await page.getByRole("button", { name: "Gửi request" }).click();
    await expect(page.getByText("200 OK")).toBeVisible();
  }
  expect(sent.map((body) => body.endpointId)).toEqual([
    "cham-chua.writing.task2-grade",
    "cham-chua.speaking.question-grade",
    "bai-tap.writing.micro",
  ]);
});

test("a suspended organization shows its status", async ({ page, request }) => {
  await setup(request, [
    org("suspended-id", "Paused Org", "owner", "suspended"),
  ]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs\/suspended-id$/);
  await expect(page.getByRole("status")).toContainText("tạm ngưng");
});

test("multiple organizations show role, status, and short IDs for duplicate names", async ({
  page,
  request,
}) => {
  await setup(request, [
    org("org-12345678", "Same name"),
    org("org-98765432", "Same name", "member"),
  ]);
  await signIn(page);
  await expect(page).toHaveURL(/\/console\/orgs$/);
  const organizations = page.getByRole("list", { name: "Organizations" });
  await expect(organizations.getByText("Owner")).toBeVisible();
  await expect(organizations.getByText("Thành viên")).toBeVisible();
  await expect(
    organizations.getByText("12345678", { exact: true })
  ).toBeVisible();
  await expect(
    organizations.getByText("98765432", { exact: true })
  ).toBeVisible();
  await organizations
    .getByRole("link", { name: /Same name.*Thành viên/ })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/org-98765432$/);
});

test("roster failure stays retryable and does not open the create form", async ({
  page,
  request,
}) => {
  await setup(request, [], { unavailable: true });
  await signIn(page);
  await expect(
    page.getByRole("alert").filter({ hasText: "Không thể tải Organization" })
  ).toContainText("Không thể tải Organization");
  await expect(page.getByRole("link", { name: "Thử lại" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Tạo Organization" })
  ).toHaveCount(0);
});

test("safe same-origin next wins while an external next is ignored", async ({
  page,
  request,
}) => {
  await setup(request, [org("one", "One Org")]);
  await page.context().clearCookies();
  await page.goto("/app/login?next=%2Fapp%2Fpricing");
  await waitForHydration(page);
  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/pricing$/);

  await setup(request, [org("one", "One Org")]);
  await page.context().clearCookies();
  await page.goto("/app/login?next=https%3A%2F%2Fattacker.test%2Fcollect");
  await waitForHydration(page);
  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/console\/orgs\/one$/);
});

test("create uses server BFF and ignores a double click", async ({
  page,
  request,
}) => {
  await setup(request);
  await signIn(page);
  await openCreationForm(page);
  await page.getByLabel("Tên Organization").fill("  New Org  ");
  const submit = page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" });
  await submit.dblclick();
  await expect(page).toHaveURL(/\/console\/orgs\/org-created-12345678$/, {
    timeout: 15_000,
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const log = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  const createRequests = log.requests.filter(
    (entry: { path: string }) => entry.path === "create"
  );
  expect(createRequests).toHaveLength(1);
  expect(createRequests[0].termsOfServiceVersion).toBe("2026-01-01-dev");
});

test("successful creations clear the attempt and use a fresh key next time", async ({
  page,
  request,
}) => {
  const legacyKeyRequests: string[] = [];
  page.on("request", (browserRequest) => {
    const path = new URL(browserRequest.url()).pathname;
    if (path.startsWith("/app/api/organizations/creation-key"))
      legacyKeyRequests.push(path);
  });
  await setup(request);
  await signIn(page);

  await openCreationForm(page);
  await page.getByLabel("Tên Organization").fill("First Org");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/org-created-12345678$/);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("aihub:organization-creation-attempt")
    )
  ).toBeNull();

  await page.goto("/app/console/orgs");
  await openCreationForm(page);
  await page.getByLabel("Tên Organization").fill("Second Org");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/org-created-00000002$/);

  const log = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  const createRequests = log.requests.filter(
    (entry: { path: string }) => entry.path === "create"
  );
  expect(createRequests).toHaveLength(2);
  expect(createRequests.map((entry: { name: string }) => entry.name)).toEqual([
    "First Org",
    "Second Org",
  ]);
  expect(createRequests[0].idempotencyKey).not.toBe(
    createRequests[1].idempotencyKey
  );
  expect(legacyKeyRequests).toEqual([]);
});

test("an idempotency conflict keeps the attempt for a manual retry", async ({
  page,
  request,
}) => {
  await setup(request, [], { createConflictOnce: true });
  await signIn(page);
  await openCreationForm(page);
  await page.getByLabel("Tên Organization").fill("Pending Org");
  const name = page.getByLabel("Tên Organization");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page.locator("form.auth-form").getByRole("alert")).toContainText(
    "đang được xử lý"
  );
  await expect(name).toHaveValue("Pending Org");
  await expect(name).toHaveAttribute("readonly", "");

  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/org-created-12345678$/);
  const log = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  const createRequests = log.requests.filter(
    (entry: { path: string }) => entry.path === "create"
  );
  expect(createRequests).toHaveLength(2);
  expect(createRequests[1].idempotencyKey).toBe(
    createRequests[0].idempotencyKey
  );
});

test("uncertain Organization creation can be retried safely", async ({
  page,
  request,
}) => {
  await setup(request, [], { createUncertainOnce: true });
  await signIn(page);
  await openCreationForm(page);
  await page.getByLabel("Tên Organization").fill("Retry Org");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page.locator("form.auth-form").getByRole("alert")).toContainText(
    "thử lại an toàn"
  );
  await page.reload();
  await openCreationForm(page);
  await expect(page.getByLabel("Tên Organization")).toHaveValue("Retry Org");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/org-created-12345678$/);
  const state = await request
    .get(`${mockUrl}/__test__/organizations/state`)
    .then((r) => r.json());
  expect(state.organizations).toHaveLength(1);
  const createRequests = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json())
    .then((log) =>
      log.requests.filter((entry: { path: string }) => entry.path === "create")
    );
  expect(createRequests).toHaveLength(2);
  expect(createRequests.map((entry: { name: string }) => entry.name)).toEqual([
    "Retry Org",
    "Retry Org",
  ]);
  expect(
    createRequests[0].idempotencyKey.match(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
  ).toBeTruthy();
  expect(createRequests[1].idempotencyKey).toBe(
    createRequests[0].idempotencyKey
  );
});

test("an expired Organization creation attempt can be resolved before starting a new attempt", async ({
  page,
  request,
}) => {
  await setup(request);
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "aihub:organization-creation-attempt",
      JSON.stringify({
        idempotencyKey: "a1b2c3d4-e5f6-4a1b-8c2d-1234567890ab",
        name: "Old Org",
        createdAt: Date.now() - 24 * 60 * 60 * 1000 - 1,
      })
    );
  });
  await signIn(page);
  await openCreationForm(page);

  await expect(page.locator("form.auth-form").getByRole("alert")).toContainText(
    "quá 24 giờ"
  );
  await expect(page.getByLabel("Tên Organization")).toHaveValue("Old Org");
  await expect(
    page
      .locator("form.auth-form")
      .getByRole("button", { name: "Tạo Organization" })
  ).toBeDisabled();
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("aihub:organization-creation-attempt")
    )
  ).not.toBeNull();

  const log = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  expect(
    log.requests.some((entry: { path: string }) => entry.path === "create")
  ).toBe(false);

  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Đã kiểm tra, bắt đầu lần tạo mới" })
    .click();
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("aihub:organization-creation-attempt")
    )
  ).toBeNull();
  await expect(page.getByLabel("Tên Organization")).toHaveValue("Old Org");
  await expect(page.getByLabel("Tên Organization")).not.toHaveAttribute(
    "readonly",
    ""
  );

  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page).toHaveURL(/\/console\/orgs\/org-created-12345678$/);
  const createRequests = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json())
    .then((result) =>
      result.requests.filter(
        (entry: { path: string }) => entry.path === "create"
      )
    );
  expect(createRequests).toHaveLength(1);
  expect(createRequests[0].idempotencyKey).not.toBe(
    "a1b2c3d4-e5f6-4a1b-8c2d-1234567890ab"
  );
});

test("an attempt without a timestamp requires checking before it can be replaced", async ({
  page,
  request,
}) => {
  await setup(request);
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "aihub:organization-creation-attempt",
      JSON.stringify({
        idempotencyKey: "a1b2c3d4-e5f6-4a1b-8c2d-1234567890ab",
        name: "Legacy Org",
      })
    );
  });
  await signIn(page);
  await openCreationForm(page);

  await expect(page.locator("form.auth-form").getByRole("alert")).toContainText(
    "không xác định được thời điểm"
  );
  await expect(page.getByLabel("Tên Organization")).toHaveValue("Legacy Org");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Đã kiểm tra, bắt đầu lần tạo mới" })
    .click();
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("aihub:organization-creation-attempt")
    )
  ).toBeNull();
  await expect(page.getByLabel("Tên Organization")).not.toHaveAttribute(
    "readonly",
    ""
  );
});

test("owner can save a JWKS URL and the readiness reminder clears", async ({
  page,
  request,
}) => {
  await setup(request, [org("identity-url", "Identity Org")]);
  await signIn(page);
  await page.goto("/app/console/orgs/identity-url/identity");
  await page.getByLabel("Issuer").fill("https://id.example.test");
  await page
    .getByRole("textbox", { name: "JWKS URL" })
    .fill("https://id.example.test/keys");
  await page
    .getByRole("button", { name: "Lưu identity configuration" })
    .click();
  await expect(page.locator(".identity-form [role=status]")).toContainText(
    "Đã lưu identity configuration"
  );
  await page.goto("/app/console/orgs/identity-url/settings");
  await expect(page.getByText(identityReadinessTitle)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cấu hình identity" })
  ).toBeVisible();
  const requests = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  expect(
    requests.requests.find(
      (item: { path: string; method?: string }) =>
        item.path === "identity-config" && item.method === "PUT"
    )
  ).toBeTruthy();
});

test("owner can use inline public JWKS and private JWK is blocked before request", async ({
  page,
  request,
}) => {
  await setup(request, [
    org("identity-inline", "Identity Inline", "owner", "active"),
  ]);
  await signIn(page);
  await page.goto("/app/console/orgs/identity-inline/identity");
  await page.getByRole("radio", { name: "Dán public JWKS" }).check();
  await page.getByLabel("Issuer").fill("https://inline.example.test");
  const input = page.getByLabel("Public JWKS (JSON)");
  await input.fill(
    JSON.stringify({
      keys: [{ kty: "RSA", kid: "public-1", n: "AQAB", e: "AQAB" }],
    })
  );
  await page
    .getByRole("button", { name: "Lưu identity configuration" })
    .click();
  await expect(page.getByRole("status")).toContainText("Đã lưu");
  await input.fill(JSON.stringify({ keys: [{ kty: "RSA", d: "private" }] }));
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.locator(".identity-form [role=alert]")).toContainText(
    "Không gửi private JWK"
  );
  const requests = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  expect(
    requests.requests.filter(
      (item: { path: string; method: string }) =>
        item.path === "identity-config" && item.method === "PUT"
    )
  ).toHaveLength(1);

  const session = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Secure-aihub_web_session"
  );
  const privateJwkResponse = await request.put(
    `${new URL(page.url()).origin}/app/api/organizations/identity-inline/identity-config`,
    {
      headers: {
        Origin: new URL(page.url()).origin,
        Cookie: `${session!.name}=${session!.value}`,
      },
      data: {
        issuer: "https://inline.example.test",
        public_keys_jwks: { keys: [{ kty: "RSA", d: "must-not-forward" }] },
      },
    }
  );
  expect(privateJwkResponse.status()).toBe(400);
  expect(await privateJwkResponse.json()).toEqual({
    error: { code: "PRIVATE_JWK_NOT_ALLOWED" },
  });
  const afterPrivateJwk = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  expect(
    afterPrivateJwk.requests.filter(
      (item: { path: string; method: string }) =>
        item.path === "identity-config" && item.method === "PUT"
    )
  ).toHaveLength(1);
});

test("identity readiness recommends signed verification, stays role-safe, and suppresses suspended prompts", async ({
  page,
  request,
}) => {
  await setup(request, [org("identity-member", "Member Identity", "member")]);
  await signIn(page);
  await page.goto("/app/console/orgs/identity-member/settings");
  await waitForHydration(page);
  const readinessNotice = page.getByRole("status");
  await expect(
    readinessNotice.getByText(identityReadinessTitle, { exact: true })
  ).toBeVisible();
  await expect(
    readinessNotice.getByText(identityReadinessSummary, { exact: true })
  ).toBeVisible();
  await expect(
    readinessNotice.getByText(/Nhờ owner cấu hình identity/)
  ).toBeVisible();
  await expect(page.getByText(/setup chưa hoàn tất/i)).toHaveCount(0);
  await expect(page.getByText("IDENTITY_CONFIG_REQUIRED")).toHaveCount(0);
  await page.goto("/app/console/orgs/identity-member/identity");
  await expect(page.getByText(/Nhờ owner cấu hình/)).toBeVisible();
  const requests = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  expect(
    requests.requests.some(
      (item: { path: string }) => item.path === "identity-config"
    )
  ).toBe(false);

  await setup(request, [
    org("identity-paused", "Paused", "owner", "suspended"),
  ]);
  await page.context().clearCookies();
  await signIn(page);
  await expect(page.getByRole("status")).toContainText("tạm ngưng");
  await expect(page.getByText(identityReadinessTitle)).toHaveCount(0);

  await setup(request, [org("identity-errors", "Identity Errors")], {
    identityErrorCode: "IDENTITY_JWKS_URL_UNSAFE",
  });
  await page.context().clearCookies();
  await signIn(page);
  await page.goto("/app/console/orgs/identity-errors/identity");
  await page.getByLabel("Issuer").fill("https://error.example.test");
  await page
    .getByRole("textbox", { name: "JWKS URL" })
    .fill("https://internal.example.test/keys");
  await page
    .getByRole("button", { name: "Lưu identity configuration" })
    .click();
  await expect(page.locator(".identity-form [role=alert]")).toContainText(
    "JWKS URL không an toàn"
  );
});

test("stable identity source reason codes have separate safe messages", async ({
  page,
  request,
}) => {
  await setup(request, [org("identity-reasons", "Identity Reasons")]);
  await signIn(page);
  await page.goto("/app/console/orgs/identity-reasons/identity");
  await page.getByLabel("Issuer").fill("https://reasons.example.test");
  await page
    .getByRole("textbox", { name: "JWKS URL" })
    .fill("https://reasons.example.test/keys");
  for (const [code, message] of [
    ["IDENTITY_JWKS_SOURCE_UNAVAILABLE", "EduAI không thể truy cập JWKS URL"],
    ["IDENTITY_JWKS_INVALID", "Public JWKS không hợp lệ"],
    ["ORGANIZATION_IDENTITY_ISSUER_CONFLICT", "Issuer này đã được dùng"],
  ]) {
    await request.post(`${mockUrl}/__test__/organizations/config`, {
      data: { identityErrorCode: code },
    });
    await page
      .getByRole("button", { name: "Lưu identity configuration" })
      .click();
    await expect(page.locator(".identity-form [role=alert]")).toContainText(
      message
    );
  }
});

test("disabled configuration requires confirmation and saves only identity inputs", async ({
  page,
  request,
}) => {
  await setup(
    request,
    [org("identity-disabled-save", "Disabled Save Org", "owner", "active")],
    {
      identityConfigs: {
        "identity-disabled-save": {
          configured: true,
          issuer: "https://saved.example.test",
          jwks_url: "https://saved.example.test/keys",
          public_keys_jwks: null,
          allowed_algorithms: ["RS256", "ES256"],
          max_assertion_ttl_seconds: 300,
          status: "disabled",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      },
      identityErrorCode: "IDENTITY_JWKS_INVALID",
      identitySaveDelayMs: 500,
    }
  );
  await signIn(page);
  await page.goto("/app/console/orgs/identity-disabled-save/identity");

  await expect(page.locator(".identity-warning")).toHaveText(
    disabledIdentityCopy
  );
  await page.getByRole("radio", { name: "Dán public JWKS" }).check();
  await page.getByRole("textbox", { name: "Public JWKS (JSON)" }).fill("{");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Public JWKS phải là JSON hợp lệ."
  );
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(await identityConfigPuts(request)).toHaveLength(0);

  await page.getByRole("radio", { name: "JWKS URL (khuyến nghị)" }).check();
  await page.getByLabel("Issuer").fill("https://edited.example.test");
  const saveButton = page.getByRole("button", { name: "Lưu thay đổi" });
  await saveButton.click();
  let confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText(disabledIdentityCopy);
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Radix attaches its Escape listener a tick after the dialog is visible, so
  // an immediate key press can land before it exists.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await expect(page.getByLabel("Issuer")).toHaveValue(
    "https://edited.example.test"
  );
  await expect(await identityConfigPuts(request)).toHaveLength(0);

  await saveButton.click();
  confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText(disabledIdentityCopy);
  // Radix attaches its outside-pointer listener a tick after the dialog is
  // visible, so an immediate click can land before it exists.
  await expect(async () => {
    await page.mouse.click(8, 8);
    await expect(confirmation).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await expect(page.getByLabel("Issuer")).toHaveValue(
    "https://edited.example.test"
  );
  await expect(await identityConfigPuts(request)).toHaveLength(0);

  await saveButton.click();
  confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText(disabledIdentityCopy);
  await confirmation.getByRole("button", { name: "Hủy" }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByLabel("Issuer")).toHaveValue(
    "https://edited.example.test"
  );
  await expect(saveButton).toBeFocused();
  await expect(await identityConfigPuts(request)).toHaveLength(0);

  await saveButton.click();
  confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText(disabledIdentityCopy);
  await confirmation.getByRole("button", { name: "Xác nhận" }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveText(
    "Public JWKS không hợp lệ hoặc không có key phù hợp. Hãy kiểm tra nội dung JSON."
  );
  await expect(page.getByLabel("Issuer")).toHaveValue(
    "https://edited.example.test"
  );
  await expect(await identityConfigPuts(request)).toHaveLength(1);

  await request.post(`${mockUrl}/__test__/organizations/config`, {
    data: { identityErrorCode: null },
  });
  await saveButton.click();
  confirmation = page.getByRole("alertdialog");
  await confirmation.getByRole("button", { name: "Xác nhận" }).click();
  await expect(
    confirmation.getByRole("button", { name: "Đang lưu…" })
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toHaveCount(0, { timeout: 5_000 });
  await expect(page.getByText("Đã lưu identity configuration.")).toBeVisible();

  const puts = await identityConfigPuts(request);
  expect(puts).toHaveLength(2);
  expect(puts[1].body).toEqual({
    issuer: "https://edited.example.test",
    jwks_url: "https://saved.example.test/keys",
  });
});

test("active identity configuration saves without a declared-mode confirmation", async ({
  page,
  request,
}) => {
  await setup(
    request,
    [
      {
        ...org("identity-active-save", "Active Save Org", "owner", "active"),
        identity_configured: true,
      },
    ],
    {
      identityConfigs: {
        "identity-active-save": {
          configured: true,
          issuer: "https://active.example.test",
          jwks_url: "https://active.example.test/keys",
          public_keys_jwks: null,
          allowed_algorithms: ["RS256", "ES256"],
          max_assertion_ttl_seconds: 300,
          status: "active",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      },
    }
  );
  await signIn(page);
  await page.goto("/app/console/orgs/identity-active-save/identity");
  await waitForHydration(page);
  await expect(page.locator(".identity-warning")).toHaveCount(0);
  await expect(page.getByText(/Declared User ID/)).toHaveCount(0);
  await page.getByLabel("Issuer").fill("https://updated.example.test");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByText("Đã lưu identity configuration.")).toBeVisible();

  const puts = await identityConfigPuts(request);
  expect(puts).toHaveLength(1);
  expect(puts[0].body).toEqual({
    issuer: "https://updated.example.test",
    jwks_url: "https://active.example.test/keys",
  });
});

test("disabled configuration remains editable with operator warning and stale 403 clears values", async ({
  page,
  request,
}) => {
  await setup(
    request,
    [org("identity-disabled", "Disabled Org", "owner", "active")],
    {
      identityConfigs: {
        "identity-disabled": {
          configured: true,
          issuer: "https://saved.example.test",
          jwks_url: "https://saved.example.test/keys",
          public_keys_jwks: null,
          allowed_algorithms: ["RS256", "ES256"],
          max_assertion_ttl_seconds: 300,
          status: "disabled",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      },
    }
  );
  await signIn(page);
  await page.goto("/app/console/orgs/identity-disabled/identity");
  await expect(page.locator(".identity-warning")).toHaveText(
    disabledIdentityCopy
  );
  await expect(page.getByLabel("Issuer")).toHaveValue(
    "https://saved.example.test"
  );
  await request.post(`${mockUrl}/__test__/organizations/config`, {
    data: { identityForbiddenOnce: true },
  });
  await page.getByLabel("Issuer").fill("https://not-saved.example.test");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Xác nhận" })
    .click();
  await expect(
    page.locator(".identity-dialog .identity-safe-notice")
  ).toContainText("đã được xóa khỏi màn hình");
  await expect(page.getByLabel("Issuer")).toHaveCount(0);
});

test("a 403 while loading identity settings refreshes the roster and hides all config values", async ({
  page,
  request,
}) => {
  await setup(
    request,
    [org("identity-get-forbidden", "Identity Get Forbidden")],
    {
      identityForbiddenOnce: true,
      identityConfigs: {
        "identity-get-forbidden": {
          configured: true,
          issuer: "https://private-detail.example.test",
          jwks_url: "https://private-detail.example.test/keys",
          public_keys_jwks: null,
          status: "active",
        },
      },
    }
  );
  const rosterCountBefore = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json())
    .then(
      (state) =>
        state.requests.filter(
          (item: { path: string }) => item.path === "roster"
        ).length
    );
  await signIn(page);
  await page.goto("/app/console/orgs/identity-get-forbidden/settings");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Cấu hình identity" }).click();
  await expect(
    page.locator(".identity-dialog .identity-safe-notice")
  ).toContainText("Không có issuer hoặc JWKS nào được hiển thị");
  await expect(
    page.getByText("https://private-detail.example.test", { exact: false })
  ).toHaveCount(0);
  const requests = await request
    .get(`${mockUrl}/__test__/organizations/requests`)
    .then((r) => r.json());
  expect(
    requests.requests.filter((item: { path: string }) => item.path === "roster")
      .length - rosterCountBefore
  ).toBeGreaterThanOrEqual(2);
});

test("creation limit explains the next step", async ({ page, request }) => {
  await setup(request, [], { creationLimit: true });
  await signIn(page);
  await openCreationForm(page);
  await page.getByLabel("Tên Organization").fill("Another Org");
  await page
    .locator("form.auth-form")
    .getByRole("button", { name: "Tạo Organization" })
    .click();
  await expect(page.locator("form.auth-form").getByRole("alert")).toContainText(
    "Organization Creation Limit"
  );
});

test("active owner can rename; backend denial and foreign IDs use generic denial", async ({
  page,
  request,
}) => {
  await setup(request, [org("rename-id", "Before")]);
  await signIn(page);
  await page.goto("/app/console/orgs/rename-id");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Đổi tên" }).click();
  await page.getByLabel("Tên mới").fill("After");
  await page.getByRole("button", { name: "Lưu tên mới" }).click();
  await expect(organizationCrumb(page, "After")).toBeVisible({
    timeout: 15_000,
  });

  await setup(request, [org("rename-id", "After")], { renameDenied: true });
  await page.goto("/app/console/orgs/rename-id");
  await waitForHydration(page);
  await page.getByRole("button", { name: "Đổi tên" }).click();
  await page.getByLabel("Tên mới").fill("Denied");
  await page.getByRole("button", { name: "Lưu tên mới" }).click();
  await expect(page).toHaveURL(/\/console\/orgs\/denied$/);
  await expect(
    page.getByText(
      "Không tìm thấy Organization hoặc bạn không có quyền truy cập."
    )
  ).toBeVisible();

  await page.goto("/app/console/orgs/unknown-org");
  await expect(page).toHaveURL(/\/console\/orgs\/denied$/);
  await expect(
    page.getByText(
      "Không tìm thấy Organization hoặc bạn không có quyền truy cập."
    )
  ).toBeVisible();

  const sessionCookie = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Secure-aihub_web_session"
  );
  const foreignRename = await request.patch(
    `${new URL(page.url()).origin}/app/api/organizations/foreign-org-known`,
    {
      headers: {
        Origin: new URL(page.url()).origin,
        Cookie: `${sessionCookie!.name}=${sessionCookie!.value}`,
      },
      data: { name: "Probe" },
    }
  );
  expect(foreignRename.status()).toBe(404);
  await page.goto("/app/console/orgs/foreign-org-known");
  await expect(page).toHaveURL(/\/console\/orgs\/denied$/);
  await expect(
    page.getByText(
      "Không tìm thấy Organization hoặc bạn không có quyền truy cập."
    )
  ).toBeVisible();
});

test("the Organization header switches to another Organization", async ({
  page,
  request,
}) => {
  await setup(request, [
    org("switch-a", "Alpha Org"),
    org("switch-b", "Beta Org", "member"),
    org("switch-c", "Gamma Org", "owner", "suspended"),
  ]);
  await signIn(page);
  await page.goto("/app/console/orgs/switch-a");
  await waitForHydration(page);

  const switcher = page.getByLabel(/^Chuyển Organization/);
  await switcher.click();
  const menu = page.getByRole("navigation", { name: "Organizations" });
  await expect(menu.getByRole("link", { name: /Alpha Org/ })).toHaveAttribute(
    "aria-current",
    "page"
  );
  // Only what differs from an active Owner is spelled out.
  await expect(menu.getByRole("link", { name: /Beta Org/ })).toContainText(
    "Thành viên"
  );
  await expect(menu.getByRole("link", { name: /Gamma Org/ })).toContainText(
    "Tạm ngưng"
  );
  await expect(menu.getByRole("link", { name: /Alpha Org/ })).not.toContainText(
    "Owner"
  );

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await switcher.click();
  await menu.getByRole("link", { name: /Beta Org/ }).click();
  await expect(page).toHaveURL(/\/console\/orgs\/switch-b$/);
  await expect(organizationCrumb(page, "Beta Org")).toBeVisible();
});

// Its own test, in a fresh browser context: signing in again on a page that
// just navigated can race a request still setting the old session cookie.
test("an Organization header lists the Sandbox beside someone's only Organization", async ({
  page,
  request,
}) => {
  await setup(request, [org("switch-only", "Only Org")]);
  await signIn(page);
  await expect(organizationCrumb(page, "Only Org")).toBeVisible();
  await page.getByLabel(/^Chuyển Organization/).click();
  await expect(
    page
      .getByRole("navigation", { name: "Organizations" })
      .getByRole("link", { name: /Sandbox/ })
  ).toContainText("Dữ liệu mẫu");
});
