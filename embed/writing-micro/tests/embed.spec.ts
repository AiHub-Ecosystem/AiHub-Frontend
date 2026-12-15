import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const version = readFileSync(
  resolve(__dirname, "..", "VERSION"),
  "utf8"
).trim();
const bundleDir = resolve(__dirname, "..", version);
const parentOrigin = "http://127.0.0.1:43151";
const bundleOrigin = "http://127.0.0.1:43150";
const foreignOrigin = "http://127.0.0.1:43152";
// ADR-0254 decision 29: the bundle only works if served under this policy.
const csp = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; frame-ancestors ${parentOrigin}; base-uri 'none'; form-action 'none'`;
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

function serve(port: number): Promise<Server> {
  const server = createServer((request, response) => {
    const name = (request.url ?? "/").split("?")[0]!.replace(/^\/|$/g, "");
    const file = name === "" ? "index.html" : name;
    try {
      const body = readFileSync(join(bundleDir, file));
      response.writeHead(200, {
        "Content-Type":
          contentTypes[extname(file)] ?? "application/octet-stream",
        "Content-Security-Policy": csp,
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve(server))
  );
}

const parentHtml = `<!doctype html>
<body style="margin:0">
  <iframe id="frame" style="width:600px;height:400px"></iframe>
  <iframe id="child" style="display:none"></iframe>
  <iframe id="other" style="display:none"></iframe>
  <script>
    window.received = [];
    window.addEventListener("message", (event) => {
      window.received.push({ origin: event.origin, data: event.data });
      // Foreign posters start only after the bundle registered its listener.
      if (event.data && event.data.type === "ready") {
        document.getElementById("child").src = "/child";
        document.getElementById("other").src = "${foreignOrigin}/";
      }
    });
  <\/script>
</body>`;

const initMessage = {
  protocol: "wispace-micro",
  version: 1,
  type: "init",
  message_id: "22222222-2222-4222-8222-222222222222",
  revision: 1,
  payload: {
    data: {
      meta: { type: "multiple_choice_single", instruction: "Choose." },
      exercise: [
        {
          questions_no: 1,
          question_text: "Pick one.",
          options: { A: "one", B: "two", C: "three", D: "four" },
        },
      ],
    },
  },
};

/** Carries content that must never reach the screen, from a forged sender. */
const foreignMessage = {
  ...initMessage,
  message_id: "55555555-5555-4555-8555-555555555555",
  payload: {
    data: {
      meta: { type: "multiple_choice_single", instruction: "FOREIGN" },
      exercise: [
        {
          questions_no: 1,
          question_text: "FOREIGN",
          options: { A: "FOREIGN", B: "FOREIGN" },
        },
      ],
    },
  },
};

/** The hidden #child posts this; it must never render, proving the source check. */
const childMessage = {
  ...initMessage,
  message_id: "66666666-6666-4666-8666-666666666666",
  payload: {
    data: {
      meta: { type: "multiple_choice_single", instruction: "CHILD" },
      exercise: [
        {
          questions_no: 1,
          question_text: "CHILD",
          options: { A: "CHILD", B: "CHILD" },
        },
      ],
    },
  },
};

const hintsMessage = {
  protocol: "wispace-micro",
  version: 1,
  type: "init",
  message_id: "44444444-4444-4444-8444-444444444444",
  revision: 1,
  payload: {
    data: {
      meta: { type: "short_writing", instruction: "Write." },
      exercise: [
        {
          questions_no: 1,
          question_text: "Write about food.",
          hint: ["Use 80 words.", "Mention one example."],
        },
        {
          questions_no: 2,
          question_text: "Write about travel.",
          hint: "Legacy string hint.",
        },
      ],
    },
  },
};

// A hidden frame that posts its init to the bundle, then reports to the parent
// so the test knows both foreign posts were delivered before the real init.
const posterHtml = (message: unknown) => `<!doctype html>
<script>
  const message = ${JSON.stringify(message)};
  window.parent.frames[0].postMessage(message, "${bundleOrigin}");
  window.parent.postMessage({ marker: true }, "${parentOrigin}");
<\/script>`;

const childHtml = posterHtml(childMessage);
const foreignHtml = posterHtml(foreignMessage);

let bundleServer: Server;
let parentServer: Server;
let foreignServer: Server;

test.beforeAll(async () => {
  bundleServer = await serve(Number(new URL(bundleOrigin).port));
  parentServer = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(request.url === "/child" ? childHtml : parentHtml);
  });
  await new Promise<void>((resolve) =>
    parentServer.listen(Number(new URL(parentOrigin).port), "127.0.0.1", () =>
      resolve()
    )
  );
  foreignServer = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(foreignHtml);
  });
  await new Promise<void>((resolve) =>
    foreignServer.listen(Number(new URL(foreignOrigin).port), "127.0.0.1", () =>
      resolve()
    )
  );
});

test.afterAll(async () => {
  await Promise.all(
    [bundleServer, parentServer, foreignServer].map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve()))
    )
  );
});

interface Received {
  origin: string;
  data: Record<string, unknown> & { type?: string; marker?: boolean };
}

function received(page: import("@playwright/test").Page): Promise<Received[]> {
  return page.evaluate(
    () => (window as unknown as { received: Received[] }).received
  );
}

async function openBundle(
  page: import("@playwright/test").Page
): Promise<import("@playwright/test").FrameLocator> {
  await page.goto(parentOrigin);
  const src = `${bundleOrigin}/?parent=${encodeURIComponent(parentOrigin)}`;
  await page.evaluate((url) => {
    const frame = document.getElementById("frame") as HTMLIFrameElement;
    frame.src = url;
  }, src);
  await expect
    .poll(() =>
      received(page).then(
        (items) => items.filter((item) => item.data.type === "ready").length
      )
    )
    .toBeGreaterThanOrEqual(1);
  return page.frameLocator("#frame");
}

function postToBundle(
  page: import("@playwright/test").Page,
  message: unknown
): Promise<void> {
  return page.evaluate(
    ([data, origin]) => {
      const frame = document.getElementById("frame") as HTMLIFrameElement;
      frame.contentWindow?.postMessage(data, origin!);
    },
    [message, bundleOrigin] as const
  );
}

test("is ready only to the allowlisted parent origin", async ({ page }) => {
  await openBundle(page);
  const [ready] = (await received(page)).filter(
    (item) => item.data.type === "ready"
  );
  expect(ready).toMatchObject({ origin: bundleOrigin });
  expect(ready.data).toMatchObject({
    protocol: "wispace-micro",
    version: 1,
    type: "ready",
  });
});

test("ignores messages from another origin or another window", async ({
  page,
}) => {
  const view = await openBundle(page);
  // The parent page starts #child and #other only after the bundle's ready,
  // so both foreign init posts reach an iframe that already listens.
  await expect
    .poll(() =>
      received(page).then(
        (items) => items.filter((item) => item.data.marker === true).length
      )
    )
    .toBe(2);
  // Both foreign inits are already posted; neither may have rendered.
  // #child has the right origin but the wrong source, #other the reverse.
  await postToBundle(page, initMessage);
  await expect(view.locator("#app")).toContainText("Choose.");
  await expect(view.locator("#app")).not.toContainText("FOREIGN");
  await expect(view.locator("#app")).not.toContainText("CHILD");
});

test("a second click on the same word selects that word", async ({ page }) => {
  const view = await openBundle(page);
  const text = "Sales was rising";
  await postToBundle(page, {
    ...initMessage,
    message_id: "33333333-3333-4333-8333-333333333333",
    payload: {
      data: {
        meta: { type: "annotation", instruction: "Mark the error." },
        exercise: [
          {
            questions_no: 1,
            question_text: "Mark.",
            text_for_annotation: text,
          },
        ],
      },
    },
  });
  const words = view.locator("button.word");
  await expect(words).toHaveCount(3);
  await words.nth(1).click();
  await expect(words.nth(1)).toHaveAttribute("aria-pressed", "true");
  await words.nth(1).click();
  await expect(words.nth(1)).toHaveAttribute("aria-pressed", "true");
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect
    .poll(async () =>
      (await received(page)).find(
        (item) => item.data.type === "attempt.submit.request"
      )
    )
    .toBeDefined();
  const submit = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { payload: { answers: Record<string, unknown> } };
  const start = text.indexOf("was");
  expect(submit.payload.answers).toEqual({
    "1": [{ start, end: start + 3 }],
  });
});

test("renders string-list and string hints", async ({ page }) => {
  const view = await openBundle(page);
  await postToBundle(page, hintsMessage);
  await expect(view.locator("#app")).toContainText("Write.");
  await expect(view.locator("#app")).toContainText("Use 80 words.");
  await expect(view.locator("#app")).toContainText("Mention one example.");
  await expect(view.locator("#app")).toContainText("Legacy string hint.");
});

test("annotation clicks send the pinned vector's spans", async ({ page }) => {
  const view = await openBundle(page);
  const text = "Sales 📈 was rising and profits was stable.";
  await postToBundle(page, {
    ...initMessage,
    message_id: "77777777-7777-4777-8777-777777777777",
    payload: {
      data: {
        meta: { type: "annotation", instruction: "Mark the errors." },
        exercise: [
          {
            questions_no: 1,
            question_text: "Mark.",
            text_for_annotation: text,
          },
        ],
      },
    },
  });
  const words = view.locator("button.word");
  // The emoji and the final "." are plain text, so only real words are buttons.
  await expect(words).toHaveCount(7);
  await expect(view.locator(".annotation-text")).toHaveText(text);

  // Vector spans {9,19} "was rising" and {32,42} "was stable".
  await words.filter({ hasText: /^was$/ }).first().click();
  await words.filter({ hasText: /^rising$/ }).click();
  await words.filter({ hasText: /^was$/ }).last().click();
  await words.filter({ hasText: /^stable$/ }).click();
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect
    .poll(async () =>
      (await received(page)).find(
        (item) => item.data.type === "attempt.submit.request"
      )
    )
    .toBeDefined();
  const submit = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { payload: { answers: Record<string, unknown> } };
  expect(submit.payload.answers).toEqual({
    "1": [
      { start: 9, end: 19 },
      { start: 32, end: 42 },
    ],
  });
});

test("a one-word annotation span is sent", async ({ page }) => {
  const view = await openBundle(page);
  const text = "Sales 📈 was rising and profits was stable.";
  await postToBundle(page, {
    ...initMessage,
    message_id: "88888888-8888-4888-8888-888888888888",
    payload: {
      data: {
        meta: { type: "annotation", instruction: "Mark the errors." },
        exercise: [
          {
            questions_no: 1,
            question_text: "Mark.",
            text_for_annotation: text,
          },
        ],
      },
    },
  });
  const words = view.locator("button.word");
  await expect(words).toHaveCount(7);
  await words.filter({ hasText: /^was$/ }).last().click();
  await words.filter({ hasText: /^was$/ }).last().click();
  await expect(words.filter({ hasText: /^was$/ }).last()).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect
    .poll(async () =>
      (await received(page)).find(
        (item) => item.data.type === "attempt.submit.request"
      )
    )
    .toBeDefined();
  const submit = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { payload: { answers: Record<string, unknown> } };
  expect(submit.payload.answers).toEqual({ "1": [{ start: 32, end: 35 }] });
});
