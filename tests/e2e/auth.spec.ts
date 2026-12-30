import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { waitForHydration } from "./hydration";
import { PROOF_KEY_COOKIE } from "../../lib/public-proof-key.mjs";

const appUrl = "http://127.0.0.1:3100";
const mockUrl = "http://127.0.0.1:3101";
const secondAppUrl = "http://127.0.0.1:3105";
const validPassword = "correct horse battery staple";

async function acceptRegistrationDocuments(page: Page) {
  await page.getByRole("checkbox").check();
}

async function resetAuthMock(request: APIRequestContext) {
  const response = await request.post(`${mockUrl}/__test__/auth/reset`);
  expect(response.status()).toBe(204);
}

async function configureConsoleRoster(request: APIRequestContext) {
  const response = await request.post(
    `${mockUrl}/__test__/organizations/config`,
    {
      data: {
        roster: [
          {
            organization_id: "auth-org-1",
            name: "Auth Org One",
            status: "active",
            entitlements: ["writing"],
            membership: { role: "owner" },
            members: [{ username: "owner", role: "owner" }],
          },
          {
            organization_id: "auth-org-2",
            name: "Auth Org Two",
            status: "active",
            entitlements: ["writing"],
            membership: { role: "owner" },
            members: [{ username: "owner", role: "owner" }],
          },
        ],
      },
    }
  );
  expect(response.status()).toBe(204);
}

async function signIn(
  page: Page,
  request: APIRequestContext,
  email = "valid@example.test"
) {
  await configureConsoleRoster(request);
  await page.goto("/app/login");
  // ponytail: a click before hydration is silently lost; slower shards lose the race.
  await waitForHydration(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
}

async function createSession(request: APIRequestContext, email: string) {
  const response = await request.post(`${appUrl}/app/api/auth/login`, {
    headers: { Origin: appUrl },
    form: { email, password: validPassword },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
  const cookie = response
    .headers()
    ["set-cookie"]?.match(/__Secure-aihub_web_session=([^;]+)/)?.[1];
  expect(cookie).toBeTruthy();
  return `__Secure-aihub_web_session=${cookie}`;
}

async function lastExchange(request: APIRequestContext) {
  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const exchanges = (await logged.json()).requests.filter(
    (entry: { path: string }) => entry.path === "exchange"
  );
  return exchanges.at(-1) as
    | {
        proofKeyValid: boolean;
        clientProofKey: { x: string; y: string } | null;
      }
    | undefined;
}

test("browser proof key survives reload and is scoped to the User Account", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await signIn(page, request, "valid@example.test");

  await expect
    .poll(async () => (await lastExchange(request))?.proofKeyValid)
    .toBe(true);
  const first = (await lastExchange(request))?.clientProofKey;
  expect(Object.keys(first ?? {}).sort()).toEqual(["crv", "kty", "x", "y"]);
  expect(first).toMatchObject({ kty: "EC", crv: "P-256" });
  expect(await page.evaluate(() => document.cookie)).toContain(
    PROOF_KEY_COOKIE
  );
  await expect
    .poll(async () => {
      const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
      const entries = (await logged.json()).requests;
      return entries.some(
        (entry: { path: string; proofValid?: boolean }) =>
          entry.path === "dpop" && entry.proofValid === true
      );
    })
    .toBe(true);

  const privateKeyExtractable = await page.evaluate(
    () =>
      new Promise<boolean | null>((resolve, reject) => {
        const open = indexedDB.open("aihub-web-proof-key");
        open.onsuccess = () => {
          const store = open.result
            .transaction("proof-keys", "readonly")
            .objectStore("proof-keys");
          const get = store.get("valid@example.test");
          get.onsuccess = () =>
            resolve(
              get.result?.privateKey
                ? (get.result.privateKey.extractable as boolean)
                : null
            );
          get.onerror = () => reject(get.error);
        };
        open.onerror = () => reject(open.error);
      })
  );
  expect(privateKeyExtractable).toBe(false);

  await page.evaluate(() =>
    sessionStorage.removeItem("aihub:web-session-last-exchange")
  );
  await page.reload();
  await expect
    .poll(async () => (await lastExchange(request))?.clientProofKey)
    .toEqual(first);

  await page.locator(".account-menu > summary").click();
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/login(\?|$)/);
  await signIn(page, request, "another@example.test");
  await expect(page).toHaveURL(/\/console\/orgs$/);
  const storedKeys = await page.evaluate(
    () =>
      new Promise<
        Array<{ scope: string; publicJwk: { x: string; y: string } }>
      >((resolve, reject) => {
        const open = indexedDB.open("aihub-web-proof-key");
        open.onsuccess = () => {
          const store = open.result
            .transaction("proof-keys", "readonly")
            .objectStore("proof-keys");
          const getAll = store.getAll();
          getAll.onsuccess = () => resolve(getAll.result);
          getAll.onerror = () => reject(getAll.error);
        };
        open.onerror = () => reject(open.error);
      })
  );
  const byScope = new Map(storedKeys.map((key) => [key.scope, key]));
  expect(byScope.get("valid@example.test")?.publicJwk.x).not.toBe(
    byScope.get("another@example.test")?.publicJwk.x
  );
});

test("protected startup requests wait for the browser proof key", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.addInitScript(`(() => {
    const subtle = crypto.subtle;
    const generateKey = subtle.generateKey.bind(subtle);
    Object.defineProperty(subtle, "generateKey", {
      configurable: true,
      value: (...args) => new Promise((resolve, reject) => {
        setTimeout(() => generateKey(...args).then(resolve, reject), 5000);
      }),
    });
  })()`);
  await signIn(page, request, "delayed-proof@example.test");

  await expect
    .poll(async () => {
      const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
      const exchanges = (
        (await logged.json()).requests as {
          path: string;
          proofKeyValid?: boolean;
        }[]
      ).filter((entry) => entry.path === "exchange");
      return (
        exchanges.length > 0 && exchanges.every((entry) => entry.proofKeyValid)
      );
    })
    .toBe(true);
});

test("session activity sends the browser proof key to the BFF", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await signIn(page, request, "valid@example.test");
  expect(await page.evaluate(() => document.cookie)).toContain(
    PROOF_KEY_COOKIE
  );
  await expect
    .poll(async () => (await lastExchange(request))?.proofKeyValid)
    .toBe(true);
  const exchanged = (await lastExchange(request))?.clientProofKey;
  const activityCookieHeaders: string[] = [];
  await page.route("**/app/api/auth/session", async (route) => {
    activityCookieHeaders.push(route.request().headers()["cookie"] ?? "");
    await route.continue();
  });

  await page.evaluate(() =>
    sessionStorage.removeItem("aihub:web-session-last-exchange")
  );
  await page.reload();
  await expect
    .poll(() =>
      activityCookieHeaders.some((header) => header.includes(PROOF_KEY_COOKIE))
    )
    .toBe(true);
  const proofKeyCookie = activityCookieHeaders.find((header) =>
    header.includes(PROOF_KEY_COOKIE)
  )!;
  const rawKey = decodeURIComponent(
    proofKeyCookie.match(new RegExp(`${PROOF_KEY_COOKIE}=([^;]*)`))?.[1] ?? ""
  );
  expect(JSON.parse(rawKey)).toEqual(exchanged);
});

test("an exchange without dpop_bound keeps Bearer sign-in working", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { unboundExchange: true },
  });
  await signIn(page, request, "valid@example.test");
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  expect((await lastExchange(request))?.proofKeyValid).toBe(true);
});

test("sign-in keeps EduAI credentials server-side and logout clears the session", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await configureConsoleRoster(request);
  await page.goto("/app/login?next=https%3A%2F%2Fattacker.test%2Fcollect");
  await expect(
    page.getByRole("heading", { name: "Đăng nhập", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Đăng ký", exact: true })
  ).toBeVisible();

  await waitForHydration(page);
  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /Console/ })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Đăng nhập", exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Đăng ký", exact: true })
  ).toHaveCount(0);

  const cookies = await page.context().cookies();
  const sessionCookie = cookies.find(
    (cookie) => cookie.name === "__Secure-aihub_web_session"
  );
  expect(sessionCookie).toBeDefined();
  expect(sessionCookie).toMatchObject({
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/app",
  });
  expect(cookies.some((cookie) => cookie.name === "__Host-aihub_refresh")).toBe(
    false
  );
  expect(await page.evaluate(() => document.cookie)).not.toContain(
    "aihub_web_session"
  );
  expect(await page.locator("body").innerText()).not.toContain("access-token-");

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  await page.locator(".account-menu > summary").click();
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  // The signed-out home is the landing app in production; Customer Web alone sends / to the console, which asks for sign-in.
  await expect(page).toHaveURL(/\/app\/login(\?|$)/);
  await expect(
    page.getByRole("heading", { name: "Đăng nhập", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Đăng ký", exact: true })
  ).toBeVisible();
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )
  ).toBe(false);

  await page.goBack();
  await expect(page).toHaveURL(/\/app\/login\?(next|error)=/);
  await expect(
    page.getByRole("heading", { name: "Console", exact: true })
  ).toHaveCount(0);
});
test("a visitor can register and safely request another verification email", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto("/app/register");
  await expect(
    page.getByRole("heading", { name: "Đăng ký", exact: true })
  ).toBeVisible();
  await page.getByLabel("Email").fill("new@example.test");
  await page.getByLabel("Username").fill("new-user");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await acceptRegistrationDocuments(page);
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();

  await expect(
    page.getByRole("heading", { name: "Kiểm tra email", exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("new@example.test", { exact: true })
  ).toBeVisible();
  const cookieAfterRegistration = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Host-aihub_signup"
  );
  expect(cookieAfterRegistration).toMatchObject({
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
  });
  expect(cookieAfterRegistration?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(cookieAfterRegistration?.expires).toBeGreaterThan(Date.now() / 1000);
  expect(cookieAfterRegistration?.expires).toBeLessThanOrEqual(
    Date.now() / 1000 + 24 * 60 * 60 + 5
  );

  await page
    .getByRole("button", { name: "Gửi lại email", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Kiểm tra email" }).getByRole("alert")
  ).toHaveText(
    "Nếu địa chỉ email này có User Account, chúng tôi sẽ gửi hướng dẫn phù hợp."
  );
  const cookieAfterResend = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Host-aihub_signup"
  );
  expect(cookieAfterResend?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(cookieAfterResend?.value).not.toBe(cookieAfterRegistration?.value);

  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { resendDown: true },
  });
  await page
    .getByRole("button", { name: "Gửi lại email", exact: true })
    .click();
  await expect(
    page.getByText("Hiện chưa thể gửi email. Vui lòng thử lại sau.", {
      exact: true,
    })
  ).toBeVisible();
  const cookieAfterFailure = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Host-aihub_signup"
  );
  expect(cookieAfterFailure?.value).toBe(cookieAfterResend?.value);

  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  const registerRequest = authRequests.filter(
    (entry: { path: string }) => entry.path === "register"
  );
  expect(registerRequest).toHaveLength(1);
  expect(registerRequest[0].browserBindingValid).toBe(true);
  expect(registerRequest[0].legalAcceptance).toEqual({
    terms_of_service_version: "2026-01-01-dev",
    privacy_policy_version: "2026-01-01-dev",
  });
  const resendRequests = authRequests.filter(
    (entry: { path: string }) => entry.path === "resend"
  );
  expect(resendRequests).toHaveLength(2);
  expect(
    resendRequests.every(
      (entry: { browserBindingValid: boolean }) => entry.browserBindingValid
    )
  ).toBe(true);
});

test("a signed-in user can record current legal documents", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await signIn(page, request);
  await request.post(`${mockUrl}/__test__/legal-acceptance/config`, {
    data: { required: true },
  });
  await page.reload();

  await expect(
    page.getByRole("heading", { name: "Cập nhật văn bản pháp lý" })
  ).toBeVisible();
  await page.getByRole("button", { name: "Đồng ý và tiếp tục" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const log = await request
    .get(`${mockUrl}/__test__/legal-acceptance/requests`)
    .then((response) => response.json());
  expect(log.requests).toEqual([
    {
      terms_of_service_version: "2026-01-01-dev",
      privacy_policy_version: "2026-01-01-dev",
    },
  ]);
});

test("email verification removes its token from the URL and offers generic recovery", async ({
  browser,
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto("/app/register");
  await page.getByLabel("Email").fill("verify-only@example.test");
  await page.getByLabel("Username").fill("verify-only");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await acceptRegistrationDocuments(page);
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Kiểm tra email", exact: true })
  ).toBeVisible();
  const registeredBinding = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Host-aihub_signup"
  )?.value;
  expect(registeredBinding).toMatch(/^[A-Za-z0-9_-]{43}$/);

  const response = await request.get(
    `${appUrl}/app/verify-email?token=private-verification-token`
  );
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");

  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await otherPage.goto(
    `${appUrl}/app/verify-email?token=private-verification-token`
  );
  await expect(otherPage).toHaveURL(`${appUrl}/app/login?verified=1`);
  await expect(otherPage.getByRole("status")).toHaveText(
    "Email đã xác minh. Vui lòng đăng nhập."
  );
  expect(await otherPage.locator("body").innerText()).not.toContain(
    "private-verification-token"
  );
  expect(
    (await otherContext.cookies()).some(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )
  ).toBe(false);
  expect(
    (await otherContext.cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(false);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(true);

  const signedInContext = await browser.newContext();
  const signedInPage = await signedInContext.newPage();
  await signIn(signedInPage, request);
  const existingSession = (await signedInContext.cookies()).find(
    (cookie) => cookie.name === "__Secure-aihub_web_session"
  )?.value;
  expect(existingSession).toBeTruthy();
  await signedInPage.goto(
    `${appUrl}/app/verify-email?token=private-verification-token`
  );
  await expect(signedInPage).toHaveURL(/\/console\/orgs$/);
  await expect(
    signedInPage.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  expect(
    (await signedInContext.cookies()).find(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )?.value
  ).toBe(existingSession);

  await otherPage.goto("/app/verify-email");
  await otherPage.reload();
  await expect(otherPage.getByRole("textbox", { name: "Email" })).toBeVisible();
  await expect(
    otherPage.getByRole("region", { name: "Xác minh email" }).getByRole("alert")
  ).toContainText("không hợp lệ hoặc đã hết hạn");
  await otherPage
    .getByRole("textbox", { name: "Email" })
    .fill("recovery@example.test");
  await otherPage
    .getByRole("button", { name: "Gửi hướng dẫn xác minh", exact: true })
    .click();
  await expect(
    otherPage.getByRole("region", { name: "Xác minh email" }).getByRole("alert")
  ).toHaveText(
    "Nếu địa chỉ email này có User Account, chúng tôi sẽ gửi hướng dẫn phù hợp."
  );
  const resentBinding = (await otherContext.cookies()).find(
    (cookie) => cookie.name === "__Host-aihub_signup"
  )?.value;
  expect(resentBinding).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(resentBinding).not.toBe(registeredBinding);

  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { verifySignIn: true },
  });
  await page.goto(`${appUrl}/app/verify-email?token=resent-verification-token`);
  await expect(page).toHaveURL(`${appUrl}/app/login?verified=1`);
  await expect(page.getByRole("status")).toHaveText(
    "Email đã xác minh. Vui lòng đăng nhập."
  );
  expect(await page.locator("body").innerText()).not.toContain(
    "resent-verification-token"
  );
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(false);

  await signedInPage.goto(
    `${appUrl}/app/verify-email?token=resent-verification-token`
  );
  await expect(signedInPage).toHaveURL(/\/console\/orgs$/);
  expect(
    (await signedInContext.cookies()).find(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )?.value
  ).toBe(existingSession);

  await otherPage.goto(
    `${appUrl}/app/verify-email?token=resent-verification-token`
  );
  await expect(otherPage).toHaveURL(/\/console\/orgs$/);
  await expect(
    otherPage.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  expect(
    (await otherContext.cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(false);
  const replay = await otherPage.evaluate(async () => {
    const response = await fetch("/app/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "resent-verification-token" }),
    });
    return { redirected: response.redirected, url: response.url };
  });
  expect(replay.redirected).toBe(true);
  expect(replay.url).toContain("/app/console");
  await expect(otherPage).toHaveURL(/\/console\/orgs$/);

  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "verify")
  ).toEqual([
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: false,
      browserBindingMatches: false,
    },
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: false,
      browserBindingMatches: false,
    },
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: true,
      browserBindingMatches: false,
    },
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: false,
      browserBindingMatches: false,
    },
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: true,
      browserBindingMatches: true,
    },
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: false,
      browserBindingMatches: false,
    },
  ]);
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "resend")
  ).toEqual([{ path: "resend", hasEmail: true, browserBindingValid: true }]);
});

test("a mail scanner can verify first without consuming the registration browser's sign-in", async ({
  browser,
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto("/app/register");
  await page.getByLabel("Email").fill("scanner@example.test");
  await page.getByLabel("Username").fill("scanner-user");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await acceptRegistrationDocuments(page);
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Kiểm tra email", exact: true })
  ).toBeVisible();
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(true);

  const scannerContext = await browser.newContext();
  const scannerPage = await scannerContext.newPage();
  await scannerPage.goto(
    `${appUrl}/app/verify-email?token=private-verification-token`
  );
  await expect(scannerPage).toHaveURL(`${appUrl}/app/login?verified=1`);
  await expect(scannerPage.getByRole("status")).toHaveText(
    "Email đã xác minh. Vui lòng đăng nhập."
  );
  expect(
    (await scannerContext.cookies()).some(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )
  ).toBe(false);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(true);

  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { verifySignIn: true },
  });
  await page.goto(
    `${appUrl}/app/verify-email?token=private-verification-token`
  );
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )
  ).toBe(true);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Host-aihub_signup"
    )
  ).toBe(false);

  const requests = (
    await (await request.get(`${mockUrl}/__test__/auth/requests`)).json()
  ).requests;
  expect(
    requests.filter((entry: { path: string }) => entry.path === "verify")
  ).toEqual([
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: false,
      browserBindingMatches: false,
    },
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: true,
      browserBindingMatches: true,
    },
  ]);

  await scannerContext.close();
});

test("a matching verification binding signs in and replaces the existing session", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await signIn(page, request);
  const oldSessionId = (await page.context().cookies()).find(
    (cookie) => cookie.name === "__Secure-aihub_web_session"
  )?.value;
  expect(oldSessionId).toBeTruthy();
  const oldCookie = `__Secure-aihub_web_session=${oldSessionId}`;

  await page.goto("/app/register");
  await page.getByLabel("Email").fill("new@example.test");
  await page.getByLabel("Username").fill("new-user");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await acceptRegistrationDocuments(page);
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Kiểm tra email", exact: true })
  ).toBeVisible();
  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { verifySignIn: true },
  });

  await page.goto(
    `${appUrl}/app/verify-email?token=matching-verification-token`
  );
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  const cookies = await page.context().cookies();
  const newSessionId = cookies.find(
    (cookie) => cookie.name === "__Secure-aihub_web_session"
  )?.value;
  expect(newSessionId).toBeTruthy();
  expect(newSessionId).not.toBe(oldSessionId);
  expect(cookies.some((cookie) => cookie.name === "__Host-aihub_signup")).toBe(
    false
  );

  const oldSession = await request.post(`${appUrl}/app/api/auth/session`, {
    headers: { Origin: appUrl, Cookie: oldCookie },
    data: {},
  });
  expect(oldSession.status()).toBe(401);
  const authRequests = (
    await (await request.get(`${mockUrl}/__test__/auth/requests`)).json()
  ).requests;
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "logout")
  ).toEqual([
    {
      path: "logout",
      hasWebSessionToken: true,
      sessionKnown: true,
      clientSecretValid: true,
    },
  ]);
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "verify")
  ).toEqual([
    {
      path: "verify",
      hasToken: true,
      browserBindingValid: true,
      browserBindingMatches: true,
    },
  ]);

  const replay = await page.evaluate(async () => {
    const response = await fetch("/app/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "matching-verification-token" }),
    });
    return { redirected: response.redirected, url: response.url };
  });
  expect(replay.redirected).toBe(true);
  expect(replay.url).toContain("/app/console");
  await expect(page).toHaveURL(/\/console\/orgs$/);
});

test("an invalid verification link gets the same generic recovery form", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto(`${appUrl}/app/verify-email?token=invalid-expired-secret`);
  await expect(page).toHaveURL(`${appUrl}/app/verify-email`);
  await expect(
    page.getByRole("region", { name: "Xác minh email" }).getByRole("alert")
  ).toContainText("không hợp lệ hoặc đã hết hạn");
  await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(
    "invalid-expired-secret"
  );
});

test("password recovery keeps confirmation generic and shows a retry delay", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto("/app/login");
  await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
  await expect(page).toHaveURL(`${appUrl}/app/forgot-password`);

  for (const email of ["known@example.test", "unknown@example.test"]) {
    await page.goto("/app/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page
      .getByRole("button", { name: "Gửi hướng dẫn", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Kiểm tra email", exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(
        "Nếu địa chỉ email này có User Account, chúng tôi sẽ gửi hướng dẫn phù hợp.",
        { exact: true }
      )
    ).toBeVisible();
    await expect(page.getByText(email, { exact: true })).toBeVisible();
  }

  await page.goto("/app/forgot-password");
  await page.getByLabel("Email").fill("rate-limit@example.test");
  await page
    .getByRole("button", { name: "Gửi hướng dẫn", exact: true })
    .click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Bạn đã gửi yêu cầu quá nhiều lần. Vui lòng thử lại sau 17 giây."
  );
  await expect(
    page.getByRole("button", { name: "Thử lại sau 17 giây", exact: true })
  ).toBeDisabled();

  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "forgot")
  ).toEqual([
    { path: "forgot", email: "known@example.test" },
    { path: "forgot", email: "unknown@example.test" },
    { path: "forgot", email: "rate-limit@example.test" },
  ]);
});

test("password reset removes its token, checks mismatch, and clears the current session", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await signIn(page, request);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )
  ).toBe(true);

  const response = await request.get(
    `${appUrl}/app/reset-password?token=private-reset-token`
  );
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");

  await page.goto(`${appUrl}/app/reset-password?token=private-reset-token`);
  await expect(page).toHaveURL(`${appUrl}/app/reset-password`);
  expect(await page.locator("body").innerText()).not.toContain(
    "private-reset-token"
  );
  const resetForm = page.locator("form.auth-form");
  await resetForm.getByLabel("Mật khẩu mới").fill(validPassword);
  await resetForm.getByLabel("Xác nhận mật khẩu").fill("different-password");
  await page.getByRole("button", { name: "Đặt mật khẩu", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Mật khẩu không khớp."
  );

  await resetForm.getByLabel("Xác nhận mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đặt mật khẩu", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Đổi mật khẩu thành công", exact: true })
  ).toBeVisible();
  await expect
    .poll(async () =>
      (await page.context().cookies()).some(
        (cookie) => cookie.name === "__Secure-aihub_web_session"
      )
    )
    .toBe(false);
  await expect(page.getByRole("link", { name: "Đăng nhập" })).toHaveAttribute(
    "href",
    "/app/login"
  );
  expect(await page.locator("body").innerText()).not.toContain(
    "private-reset-token"
  );

  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "reset")
  ).toEqual([{ path: "reset", hasToken: true, hasPassword: true }]);
});

test("an invalid or reloaded reset link offers a fresh recovery link", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto(`${appUrl}/app/reset-password?token=invalid-expired-secret`);
  await expect(page).toHaveURL(`${appUrl}/app/reset-password`);
  const resetForm = page.locator("form.auth-form");
  await resetForm.getByLabel("Mật khẩu mới").fill(validPassword);
  await resetForm.getByLabel("Xác nhận mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đặt mật khẩu", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Đặt mật khẩu mới" }).getByRole("alert")
  ).toContainText("không hợp lệ hoặc đã hết hạn");
  await expect(
    page.getByRole("link", { name: "Yêu cầu liên kết mới", exact: true })
  ).toHaveAttribute("href", "/app/forgot-password");
  expect(await page.locator("body").innerText()).not.toContain(
    "invalid-expired-secret"
  );

  await page.reload();
  await expect(
    page.getByRole("region", { name: "Đặt mật khẩu mới" }).getByRole("alert")
  ).toContainText("không hợp lệ hoặc đã hết hạn");
  await expect(page.locator("form.auth-form")).toHaveCount(0);

  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "reset")
  ).toEqual([{ path: "reset", hasToken: true, hasPassword: true }]);
});

test("registration reports a duplicate identity and clears only the password", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto("/app/register");
  await page.getByLabel("Email").fill("taken@example.test");
  await page.getByLabel("Username").fill("kept-username");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await acceptRegistrationDocuments(page);
  await page
    .getByRole("button", { name: "Tạo tài khoản", exact: true })
    .click();

  await expect(
    page.getByRole("region", { name: "Đăng ký" }).getByRole("alert")
  ).toContainText("Email hoặc username đã được dùng");
  await expect(page.getByLabel("Email")).toHaveValue("taken@example.test");
  await expect(page.getByLabel("Username")).toHaveValue("kept-username");
  await expect(page.getByLabel("Mật khẩu")).toHaveValue("");
});

test("credential failures share one message and rate limits show a retry delay", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  const messages: string[] = [];
  for (const email of [
    "wrong@example.test",
    "pending@example.test",
    "disabled@example.test",
  ]) {
    await page.goto("/app/login");
    await waitForHydration(page);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Mật khẩu").fill(validPassword);
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toHaveText(/\S/);
    messages.push(await alert.innerText());
  }
  expect(new Set(messages).size).toBe(1);
  expect(messages[0]).toBe("Email hoặc mật khẩu không đúng.");

  await page.goto("/app/login");
  await waitForHydration(page);
  await page.getByLabel("Email").fill("rate-limit@example.test");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 17 giây."
  );
});

test("rejects foreign or missing Origin and shares EduAI sessions across app instances", async ({
  request,
}) => {
  await resetAuthMock(request);
  const originCases: Record<string, string>[] = [
    { Origin: "https://attacker.test" },
    {},
  ];
  for (const path of ["login", "logout", "session"]) {
    for (const headers of originCases) {
      const response = await request.post(`${appUrl}/app/api/auth/${path}`, {
        headers,
        form: { email: "valid@example.test", password: validPassword },
      });
      expect(response.status()).toBe(403);
    }
  }
  for (const path of [
    "register",
    "resend-verification",
    "verify-email",
    "forgot-password",
    "reset-password",
  ]) {
    for (const headers of originCases) {
      const response = await request.post(`${appUrl}/app/api/auth/${path}`, {
        headers,
        data:
          path === "register"
            ? {
                email: "user@example.test",
                username: "user",
                password: validPassword,
              }
            : path === "verify-email"
              ? { token: "test-token" }
              : path === "reset-password"
                ? { token: "test-token", password: validPassword }
                : { email: "user@example.test" },
      });
      expect(response.status()).toBe(403);
    }
  }
  const beforeLogin = await request.get(`${mockUrl}/__test__/auth/requests`);
  expect((await beforeLogin.json()).requests).toEqual([]);

  const cookie = await createSession(request, "expiring@example.test");
  const touched = await request.post(`${appUrl}/app/api/auth/session`, {
    headers: { Origin: appUrl, Cookie: cookie },
    data: {},
  });
  expect(touched.status()).toBe(204);
  expect(touched.headers()["set-cookie"]).toContain("Max-Age=2592000");
  const cookieHeader = { Cookie: cookie };
  const [first, second] = await Promise.all([
    request.get(`${appUrl}/app/console`, { headers: cookieHeader }),
    request.get(`${secondAppUrl}/console`, { headers: cookieHeader }),
  ]);
  expect(first.status()).toBe(200);
  expect(second.status()).toBe(200);
  expect(await first.text()).toContain("Console");
  expect(await second.text()).toContain("Console");

  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  const exchanges = authRequests.filter(
    (entry: { path: string }) => entry.path === "exchange"
  );
  expect(exchanges.length).toBeGreaterThanOrEqual(2);
  expect(
    exchanges.every(
      (entry: { sessionKnown: boolean; clientSecretValid: boolean }) =>
        entry.sessionKnown && entry.clientSecretValid
    )
  ).toBe(true);
  expect(
    authRequests.filter((entry: { path: string }) => entry.path === "login")
  ).toHaveLength(1);
});

test("a rejected session exchange ends the session and logout clears it during an EduAI outage", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { sessionExchangeUnauthorized: true },
  });
  await page.goto("/app/login");
  await waitForHydration(page);
  await page.getByLabel("Email").fill("expiring@example.test");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/login\?error=session/);
  await expect
    .poll(async () =>
      (await page.context().cookies()).some(
        (cookie) => cookie.name === "__Secure-aihub_web_session"
      )
    )
    .toBe(false);

  await resetAuthMock(request);
  await signIn(page, request);
  await request.post(`${mockUrl}/__test__/auth/mode`, {
    data: { logoutDown: true },
  });
  await page.locator(".account-menu > summary").click();
  await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
  // The signed-out home is the landing app in production; Customer Web alone sends / to the console, which asks for sign-in.
  await expect(page).toHaveURL(/\/app\/login(\?|$)/);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "__Secure-aihub_web_session"
    )
  ).toBe(false);
  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const authRequests = (await logged.json()).requests;
  expect(
    authRequests.some((entry: { path: string }) => entry.path === "logout")
  ).toBe(true);
});

test("logout revokes the Web Session across frontend instances", async ({
  request,
}) => {
  await resetAuthMock(request);
  const cookie = await createSession(request, "valid@example.test");
  const logout = await request.post(`${appUrl}/app/api/auth/logout`, {
    headers: { Origin: appUrl, Cookie: cookie },
    maxRedirects: 0,
  });
  expect(logout.status()).toBe(303);

  const protectedPage = await request.get(`${secondAppUrl}/console`, {
    headers: { Cookie: cookie },
  });
  expect(await protectedPage.text()).toContain("Đăng nhập");
});

test("a lost proof key forces re-sign-in and a new sign-in binds a new key", async ({
  page,
  request,
}) => {
  await resetAuthMock(request);
  await page.goto("/app/login");
  await waitForHydration(page);
  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await waitForHydration(page);

  async function boundExchangeCount() {
    const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
    const requests = (await logged.json()).requests as {
      path: string;
      proofKeyThumbprint?: string | null;
    }[];
    return requests.filter(
      (entry) => entry.path === "exchange" && entry.proofKeyThumbprint
    ).length;
  }
  const before = await boundExchangeCount();
  expect(before).toBeGreaterThan(0);

  // Replace the browser key without touching the Web Session cookie: a new
  // IndexedDB key plus a cookie carrying a different public JWK.
  await page.evaluate(async (name) => {
    await new Promise<void>((resolve, reject) => {
      const drop = indexedDB.deleteDatabase("aihub-web-proof-key");
      drop.onsuccess = () => resolve();
      drop.onerror = () => reject(drop.error);
    });
    document.cookie = `${name}=${encodeURIComponent(
      JSON.stringify({
        kty: "EC",
        crv: "P-256",
        x: "a".repeat(43),
        y: "b".repeat(43),
      })
    )}; Path=/app; Max-Age=2592000; SameSite=Strict; Secure`;
  }, PROOF_KEY_COOKIE);

  // The rejected session can abort the original navigation (SessionActivity
  // reloads on 401); what matters is where the browser ends up.
  await page.goto("/app/console/orgs", { waitUntil: "commit" }).catch(() => {});
  await expect(page).toHaveURL(/\/app\/login(\?|$)/u);
  // The BFF dropped the bound session; it did not re-exchange a key against it.
  expect(await boundExchangeCount()).toBe(before);

  await page.getByLabel("Email").fill("valid@example.test");
  await page.getByLabel("Mật khẩu").fill(validPassword);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/console\/orgs$/);
  await expect(
    page.getByRole("heading", { name: "Organizations", exact: true })
  ).toBeVisible();
  const logged = await request.get(`${mockUrl}/__test__/auth/requests`);
  const exchanges = (
    (await logged.json()).requests as {
      path: string;
      proofKeyThumbprint?: string | null;
    }[]
  ).filter((entry) => entry.path === "exchange" && entry.proofKeyThumbprint);
  expect(exchanges.at(-1)?.proofKeyThumbprint).not.toBe(
    exchanges[0].proofKeyThumbprint
  );
});
