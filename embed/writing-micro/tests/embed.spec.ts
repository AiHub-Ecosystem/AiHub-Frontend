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
  <script>
    window.received = [];
    window.addEventListener("message", (event) => {
      window.received.push({ origin: event.origin, data: event.data });
    });
    // Resolves once the bundle's document has loaded, so a post after it
    // cannot beat the message listener.
    window.loadFrame = (url) => {
      const frame = document.getElementById("frame");
      return new Promise((done) => {
        frame.addEventListener("load", () => done(), { once: true });
        frame.src = url;
      });
    };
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

/** The hidden #child posts this; it must never render, proving the source check. */
const childMessage = {
  ...initMessage,
  message_id: "66666666-6666-4666-8666-666666666666",
  revision: 3,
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

let bundleServer: Server;
let parentServer: Server;

test.beforeAll(async () => {
  bundleServer = await serve(Number(new URL(bundleOrigin).port));
  parentServer = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(parentHtml);
  });
  await new Promise<void>((resolve) =>
    parentServer.listen(Number(new URL(parentOrigin).port), "127.0.0.1", () =>
      resolve()
    )
  );
});

test.afterAll(async () => {
  await Promise.all(
    [bundleServer, parentServer].map(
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
  page: import("@playwright/test").Page,
  declaredParent: string = parentOrigin
): Promise<import("@playwright/test").FrameLocator> {
  await page.goto(parentOrigin);
  const src = `${bundleOrigin}/?parent=${encodeURIComponent(declaredParent)}`;
  await page.evaluate(
    (url) =>
      (
        window as unknown as { loadFrame(url: string): Promise<void> }
      ).loadFrame(url),
    src
  );
  return page.frameLocator("#frame");
}

function postToBundle(
  page: import("@playwright/test").Page,
  message: unknown,
  origin: string = bundleOrigin
): Promise<void> {
  return page.evaluate(
    ([data, target]) => {
      const frame = document.getElementById("frame") as HTMLIFrameElement;
      frame.contentWindow?.postMessage(data, target!);
    },
    [message, origin] as const
  );
}

/**
 * Counts messages reaching the bundle frame after the bundle's own listener,
 * so a non-zero count means the guards let the message through.
 */
async function recordBundleMessages(
  view: import("@playwright/test").FrameLocator
): Promise<() => Promise<number>> {
  await view.locator("body").evaluate(() => {
    (window as unknown as { delivered: number }).delivered = 0;
    window.addEventListener("message", () => {
      (window as unknown as { delivered: number }).delivered += 1;
    });
  });
  return () =>
    view
      .locator("body")
      .evaluate(() => (window as unknown as { delivered: number }).delivered);
}

/** Clicks Submit and returns the answers of the attempt.submit.request sent. */
async function submittedAnswers(
  page: import("@playwright/test").Page,
  view: import("@playwright/test").FrameLocator
): Promise<Record<string, unknown>> {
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
  return submit.payload.answers;
}

function annotationInit(messageId: string, text: string): unknown {
  return {
    ...initMessage,
    message_id: messageId,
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
  };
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

test("ignores messages from another origin", async ({ page }) => {
  // The bundle declares another origin as its parent, so the real parent is
  // the right source with the wrong origin.
  const view = await openBundle(page, foreignOrigin);
  const delivered = await recordBundleMessages(view);
  await postToBundle(page, initMessage);
  // The bundle's listener runs before the recorder, so once the message is
  // recorded the origin check has already decided.
  await expect.poll(delivered).toBe(1);
  await expect(view.locator("#app")).toContainText(
    "Waiting for the practice item…"
  );
});

test("ignores messages from another window", async ({ page }) => {
  // The real parent is trusted by origin, so only the source check can stop
  // the CHILD init posted from #child.
  const view = await openBundle(page);
  const delivered = await recordBundleMessages(view);
  const child = page.frameLocator("#child");
  await child.locator("body").evaluate(
    (_, { message, origin }) => {
      const frame = window.parent.document.getElementById(
        "frame"
      ) as HTMLIFrameElement;
      frame.contentWindow!.postMessage(message, origin);
    },
    { message: childMessage, origin: bundleOrigin }
  );
  await expect.poll(delivered).toBe(1);
  await expect(view.locator("#app")).toContainText(
    "Waiting for the practice item…"
  );
});

test("a second click on the same word selects that word", async ({ page }) => {
  const view = await openBundle(page);
  const text = "Sales was rising";
  await postToBundle(
    page,
    annotationInit("33333333-3333-4333-8333-333333333333", text)
  );
  const words = view.locator("button.word");
  await expect(words).toHaveCount(3);
  await words.nth(1).click();
  await expect(words.nth(1)).toHaveAttribute("aria-pressed", "true");
  await words.nth(1).click();
  await expect(words.nth(1)).toHaveAttribute("aria-pressed", "true");
  const answers = await submittedAnswers(page, view);
  const start = text.indexOf("was");
  expect(answers).toEqual({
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
  await postToBundle(
    page,
    annotationInit("77777777-7777-4777-8777-777777777777", text)
  );
  const words = view.locator("button.word");
  // The emoji and the final "." are plain text, so only real words are buttons.
  await expect(words).toHaveCount(7);
  await expect(view.locator(".annotation-text")).toHaveText(text);

  // Vector spans {9,19} "was rising" and {32,42} "was stable".
  await words.filter({ hasText: /^was$/ }).first().click();
  await words.filter({ hasText: /^rising$/ }).click();
  await words.filter({ hasText: /^was$/ }).last().click();
  await words.filter({ hasText: /^stable$/ }).click();
  expect(await submittedAnswers(page, view)).toEqual({
    "1": [
      { start: 9, end: 19 },
      { start: 32, end: 42 },
    ],
  });
});

test("a one-word annotation span is sent", async ({ page }) => {
  const view = await openBundle(page);
  const text = "Sales 📈 was rising and profits was stable.";
  await postToBundle(
    page,
    annotationInit("88888888-8888-4888-8888-888888888888", text)
  );
  const words = view.locator("button.word");
  await expect(words).toHaveCount(7);
  await words.filter({ hasText: /^was$/ }).last().click();
  await words.filter({ hasText: /^was$/ }).last().click();
  await expect(words.filter({ hasText: /^was$/ }).last()).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  expect(await submittedAnswers(page, view)).toEqual({
    "1": [{ start: 32, end: 35 }],
  });
});

test("clearing every highlight sends an empty span list", async ({ page }) => {
  const view = await openBundle(page);
  await postToBundle(
    page,
    annotationInit("99999999-9999-4999-8999-999999999999", "Sales was rising")
  );
  const words = view.locator("button.word");
  await expect(words).toHaveCount(3);
  await words.nth(1).click();
  await words.nth(1).click();
  await expect(words.nth(1)).toHaveAttribute("aria-pressed", "true");
  await words.nth(1).click();
  await expect(words.nth(1)).toHaveAttribute("aria-pressed", "false");
  expect(await submittedAnswers(page, view)).toEqual({ "1": [] });
});
