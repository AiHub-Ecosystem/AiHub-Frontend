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
  deleteFailure?: boolean;
};

async function setup(request: APIRequestContext, options: Options = {}) {
  const {
    role = "owner",
    status = "active",
    origins = {},
    unavailable = false,
    refusal = false,
    limit = false,
    deleteFailure = false,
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
            embed_id: "emb_01J00000000000000000000001",
            origins: origins.production ?? [],
          },
          {
            environment: "sandbox",
            embed_id: "emb_01J00000000000000000000002",
            origins: origins.sandbox ?? [],
          },
        ],
      },
      writingEmbedOriginsUnavailable: unavailable,
      writingEmbedOriginRefusal: refusal,
      writingEmbedOriginLimit: limit,
      writingEmbedOriginDeleteFailure: deleteFailure,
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
    await expect(
      page.getByText("emb_01J00000000000000000000001")
    ).toBeVisible();
    await expect(
      page.getByText("emb_01J00000000000000000000002")
    ).toBeVisible();
    await expect(page.getByText("Đã dùng 1/20 địa chỉ trang")).toHaveCount(2);
    await expect(page.getByText("https://prod.example.com")).toBeVisible();
    await expect(page.getByText("https://sandbox.example.com")).toBeVisible();
    if (role === "owner") expect(await violations(page)).toEqual([]);

    const production = page.getByRole("textbox", {
      name: "Địa chỉ trang Production",
    });
    await production.fill("https://new.example.com/path");
    await expect(
      page.getByText("Sẽ lưu: https://new.example.com")
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Thêm địa chỉ trang" })
      .first()
      .click();
    await expect(
      page.getByText("Đã rút gọn thành địa chỉ trang: https://new.example.com.")
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Thêm địa chỉ trang" })
      .first()
      .click();
    await expect(
      page.getByText("https://new.example.com", { exact: true })
    ).toBeVisible();
    await expect(page.getByText("Đã lưu địa chỉ trang.")).toBeVisible();
    await production.fill("https://new.example.com");
    await page
      .getByRole("button", { name: "Thêm địa chỉ trang" })
      .first()
      .click();
    await expect(page.getByText("Đã lưu địa chỉ trang.")).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Xóa địa chỉ trang https://new.example.com",
      })
    ).toHaveCount(1);
    await page
      .getByRole("button", { name: "Thêm địa chỉ trang" })
      .nth(1)
      .click();
    await expect(page.getByText(/Địa chỉ trang không hợp lệ/)).toBeVisible();

    const sandbox = page.getByRole("textbox", {
      name: "Địa chỉ trang Sandbox",
    });
    await sandbox.fill("http://localhost:3000");
    await page
      .getByRole("button", { name: "Thêm địa chỉ trang" })
      .nth(1)
      .click();
    await expect(page.getByText("Đã lưu địa chỉ trang.")).toBeVisible();

    await page
      .getByRole("button", {
        name: "Xóa địa chỉ trang https://new.example.com",
      })
      .click();
    const dialog = page.getByRole("alertdialog", {
      name: "Xóa địa chỉ trang?",
    });
    await expect(dialog).toContainText("ngừng chấm bài và gửi câu trả lời");
    await expect(dialog).toContainText(
      "vẫn hiện trên màn hình nhưng không thể gửi đi"
    );
    if (role === "owner") {
      await request.post(`${mockUrl}/__test__/organizations/config`, {
        data: { writingEmbedOriginDeleteFailure: true },
      });
      await dialog.getByRole("button", { name: "Xóa địa chỉ trang" }).click();
      await expect(dialog.locator('p[role="alert"]')).toContainText(
        "AIHUB chưa thể lưu"
      );
      await expect(dialog).toBeVisible();
      await request.post(`${mockUrl}/__test__/organizations/config`, {
        data: { writingEmbedOriginDeleteFailure: false },
      });
    }
    await dialog.getByRole("button", { name: "Xóa địa chỉ trang" }).click();
    await expect(
      page.getByRole("button", {
        name: "Xóa địa chỉ trang https://new.example.com",
      })
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Production" })
    ).toBeFocused();
    if (role === "owner") {
      await page
        .getByRole("button", {
          name: "Xóa địa chỉ trang https://prod.example.com",
        })
        .click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Giữ lại" })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Xóa địa chỉ trang https://prod.example.com",
        })
      ).toBeFocused();
    }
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
    "Không thể tải danh sách địa chỉ trang"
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
    .getByRole("textbox", { name: "Địa chỉ trang Production" })
    .fill("https://twentyone.example.com");
  await page
    .getByRole("button", { name: "Thêm địa chỉ trang" })
    .first()
    .click();
  await expect(page.locator('p[role="alert"]')).toContainText(
    "giới hạn 20 địa chỉ trang"
  );

  await setup(request, { refusal: true });
  await page.reload();
  await page
    .getByRole("textbox", { name: "Địa chỉ trang Production" })
    .fill("https://denied.example.com");
  await page
    .getByRole("button", { name: "Thêm địa chỉ trang" })
    .first()
    .click();
  await expect(page.locator('p[role="alert"]')).toContainText(
    "Địa chỉ trang không hợp lệ"
  );
});

test("suspended owners keep the audit log, while Writing iframe settings stay hidden", async ({
  page,
  request,
}) => {
  await setup(request, { role: "owner", status: "suspended" });
  await signIn(page, "owner");
  await page.goto(`/app/console/orgs/${organizationId}/settings?tab=audit`);
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Cài đặt" }).getByRole("link", {
      name: "Writing iframe",
    })
  ).toHaveCount(0);
});

declare global {
  interface Window {
    axe: typeof axe;
  }
}
