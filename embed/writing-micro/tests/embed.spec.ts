import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const bundleDir = resolve(__dirname, "..", "1.0.0");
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
  <iframe id="child" src="/child" style="display:none"></iframe>
  <iframe id="other" src="http://127.0.0.1:43152/" style="display:none"></iframe>
  <script>
    window.received = [];
    window.addEventListener("message", (event) => {
      window.received.push({ origin: event.origin, data: event.data });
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

const posterHtml = (target: string) => `<!doctype html>
<script>
  const message = ${JSON.stringify(initMessage)};
  ${target}
  window.parent.postMessage({ marker: true }, "http://127.0.0.1:43151");
<\/script>`;

const childHtml = posterHtml(
  `window.parent.frames[0].postMessage(message, "http://127.0.0.1:43150");`
);
const foreignHtml = posterHtml(
  `window.parent.frames[0].postMessage(message, "http://127.0.0.1:43150");`
);

let bundleServer: Server;
let parentServer: Server;
let foreignServer: Server;

test.beforeAll(async () => {
  bundleServer = await serve(43150);
  parentServer = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(request.url === "/child" ? childHtml : parentHtml);
  });
  await new Promise<void>((resolve) =>
    parentServer.listen(43151, "127.0.0.1", () => resolve())
  );
  foreignServer = createServer((_, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(foreignHtml);
  });
  await new Promise<void>((resolve) =>
    foreignServer.listen(43152, "127.0.0.1", () => resolve())
  );
});

test.afterAll(async () => {
  await Promise.all(
    [bundleServer, parentServer, foreignServer].map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve()))
    )
  );
});

const parentOrigin = "http://127.0.0.1:43151";
const bundleOrigin = "http://127.0.0.1:43150";

interface Received {
  origin: string;
  data: { type?: string; marker?: boolean };
}

function received(page: import("@playwright/test").Page): Promise<Received[]> {
  return page.evaluate(
    () => (window as unknown as { received: Received[] }).received
  );
}

test("is ready only to the allowlisted parent origin", async ({ page }) => {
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
    .toBe(1);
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
  await page.goto(parentOrigin);
  const src = `${bundleOrigin}/?parent=${encodeURIComponent(parentOrigin)}`;
  await page.evaluate((url) => {
    const frame = document.getElementById("frame") as HTMLIFrameElement;
    frame.src = url;
  }, src);
  const frame = page.frameLocator("#frame");
  // #child is the allowlisted origin but a sibling window; #other is a
  // different origin. Both post a valid init to the bundle frame.
  await expect
    .poll(() =>
      received(page).then(
        (items) => items.filter((item) => item.data.marker === true).length
      )
    )
    .toBe(2);
  await page.waitForTimeout(200);
  await expect(frame.locator("#app")).toContainText("Waiting");
});
