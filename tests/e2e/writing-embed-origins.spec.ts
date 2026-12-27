import axe from "axe-core";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { waitForHydration } from "./hydration";

const mockUrl = "http://127.0.0.1:3101";
const organizationId = "org-embed-12345678";
const password = "correct horse battery staple";
type Options = {
  role?: string;
  status?: string;
  origins?: { production?: string[]; sandbox?: string[] };
  unavailable?: boolean;
  refusal?: boolean;
  limit?: boolean;
};

async function setup(request: APIRequestContext, options: Options = {}) {
  const {
    role = "owner",
    status = "active",
    origins = {},
    unavailable = false,
    refusal = false,
    limit = false,
  } = options;
  await request.post(`${mockUrl}/__test__/auth/reset`);
  await request.post(`${mockUrl}/__test__/organizations/config`, {
    data: {
      roster: [
        {
          organization_id: organizationId,
          name: "Writing Org",
          status,
          identity_configured: false,
          entitlements: ["writing"],
          membership: { role },
          members: [{ username: "owner", role }],
        },
      ],
      writingEmbedOrigins: {
        [organizationId]: [
          {
            environment: "production",
            embed_id: "embed-prod-e2e",
            origins: origins.production ?? [],
          },
          {
            environment: "sandbox",
            embed_id: "embed-e2e",
            origins: origins.sandbox ?? [],
          },
        ],
      },
      writingEmbedOriginsUnavailable: unavailable,
      writingEmbedOriginRefusal: refusal,
      writingEmbedOriginLimit: limit,
    },
  });
}

async function signIn(page: Page, role: string) {
  await page.context().clearCookies();
  await page.goto("/app/login");
  await waitForHydration(page);
  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/console/orgs/${organizationId}$`));
  if (role === "member") {
    await expect(
      page
        .getByRole("navigation", { name: "Console" })
        .getByRole("link", { name: "Cài đặt" })
    ).toHaveCount(0);
    return;
  }
  await page.goto(
    `/app/console/orgs/${organizationId}/settings?tab=writing-embed-origins`
  );
}

async function violations(page: Page) {
  await page.addScriptTag({ content: axe.source });
  return page.evaluate(async () => {
    await Promise.all(
      document.getAnimations().map((animation) => animation.finished)
    );
    const result = await window.axe.run(
      { exclude: [[".aihub-logo-text"], [".eduai-logo"]] },
      {
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
        },
      }
    );
    return result.violations.map((item) => ({
      rule: item.id,
      targets: item.nodes.map((node) => node.target.join(" ")),
    }));
  });
}

test("owners and admins manage origins; members and unavailable backend stay safe", async ({
  page,
  request,
}) => {
  for (const role of ["owner", "admin"]) {
    await setup(request, {
      role,
      origins: {
        production: ["https://prod.example.com"],
        sandbox: ["https://sandbox.example.com"],
      },
    });
    await signIn(page, role);
    await expect(
      page.getByRole("heading", { name: "Writing iframe" })
    ).toBeVisible();
    await expect(page.getByText("embed-prod-e2e")).toBeVisible();
    await expect(page.getByText("embed-e2e")).toBeVisible();
    await expect(page.getByText("Đã dùng 1/20 origin")).toHaveCount(2);
    await expect(page.getByText("https://prod.example.com")).toBeVisible();
    await expect(page.getByText("https://sandbox.example.com")).toBeVisible();
    if (role === "owner") {
      await page.screenshot({
        path: "test-results/docs-captures/desktop/console-writing-embed-origins.png",
        fullPage: true,
      });
    }
    if (role === "owner") expect(await violations(page)).toEqual([]);

    const production = page.getByRole("textbox", { name: "Origin Production" });
    await production.fill("https://new.example.com/path");
    await page.getByRole("button", { name: "Thêm origin" }).first().click();
    await expect(
      page.getByText("Đã rút gọn thành origin: https://new.example.com.")
    ).toBeVisible();
    await page.getByRole("button", { name: "Thêm origin" }).first().click();
    await expect(
      page.getByText("https://new.example.com", { exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Thêm origin" }).first().click();
    await expect(page.getByText("Đã lưu origin.")).toBeVisible();
    await page.getByRole("button", { name: "Thêm origin" }).nth(1).click();
    await expect(page.getByText(/Origin không hợp lệ/)).toBeVisible();

    const sandbox = page.getByRole("textbox", { name: "Origin Sandbox" });
    await sandbox.fill("http://localhost:3000");
    await page.getByRole("button", { name: "Thêm origin" }).nth(1).click();
    await expect(page.getByText("Đã lưu origin.")).toBeVisible();

    await page
      .getByRole("button", { name: "Xóa https://new.example.com" })
      .click();
    const dialog = page.getByRole("alertdialog", { name: "Xóa origin?" });
    await expect(dialog).toContainText("ngừng hoạt động ngay lập tức");
    await expect(dialog).toContainText("mất câu trả lời chưa gửi");
    await dialog.getByRole("button", { name: "Xóa origin" }).click();
    await expect(
      page.getByRole("button", { name: "Xóa https://new.example.com" })
    ).toHaveCount(0);
  }

  await setup(request, { role: "member" });
  await signIn(page, "member");
  await page.goto(
    `/app/console/orgs/${organizationId}/settings?tab=writing-embed-origins`
  );
  await expect(
    page
      .getByRole("navigation", { name: "Cài đặt" })
      .getByRole("link", { name: "Writing iframe" })
  ).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Thông tin" })).toBeVisible();

  await setup(request, { role: "owner", unavailable: true });
  await signIn(page, "owner");
  await expect(page.locator('p[role="alert"]')).toContainText(
    "Không thể tải danh sách origin"
  );
});

test("the backend limit and refusal are shown", async ({ page, request }) => {
  await setup(request, {
    limit: true,
    origins: {
      production: Array.from(
        { length: 20 },
        (_, index) => `https://h${index}.example.com`
      ),
    },
  });
  await signIn(page, "owner");
  await page
    .getByRole("textbox", { name: "Origin Production" })
    .fill("https://twentyone.example.com");
  await page.getByRole("button", { name: "Thêm origin" }).first().click();
  await expect(page.locator('p[role="alert"]')).toContainText(
    "giới hạn 20 origin"
  );

  await setup(request, { refusal: true });
  await page.reload();
  await page
    .getByRole("textbox", { name: "Origin Production" })
    .fill("https://denied.example.com");
  await page.getByRole("button", { name: "Thêm origin" }).first().click();
  await expect(page.locator('p[role="alert"]')).toContainText(
    "Origin không hợp lệ"
  );
});

declare global {
  interface Window {
    axe: typeof axe;
  }
}
