import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";

import type { ExerciseType, Snapshot, SnapshotQuestion } from "../src/types.js";

const version = readFileSync(resolve(__dirname, "..", "VERSION"), "utf8").trim();
const bundleDir = resolve(__dirname, "..", version);
const bundleOrigin = "http://127.0.0.1:3160";
const parentOrigin = "http://127.0.0.1:3161";
/** ADR-0283 decision 16: session mode adds `connect-src 'self'`. */
const sessionCsp = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors ${parentOrigin}; base-uri 'none'; form-action 'none'`;
const token = "test-token-value";
const exerciseId = "123e4567-e89b-52d3-a456-426614174000";

const vectorFile = JSON.parse(
  readFileSync(
    resolve(__dirname, "..", "fixtures", "practice-grading-vectors.v1.json"),
    "utf8"
  )
) as {
  objective: Array<{
    type: ExerciseType;
    data: Snapshot;
    attempts: Array<{
      name: string;
      answers: Record<string, unknown>;
      expect: { error?: string; correct_count?: number; total?: number };
    }>;
  }>;
};

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

/** What the fake API saw: enough to prove the headers and the token's absence. */
interface Seen {
  readonly url: string;
  readonly authorization?: string;
  readonly idempotencyKey?: string;
  readonly body: unknown;
}

interface FakeApi {
  readonly seen: Seen[];
  /** Set by a test to make the next call answer this way. */
  next:
    | { kind: "view" }
    | { kind: "load_failed" }
    | { kind: "unsupported" }
    | { kind: "attempt"; correct: number; total: number }
    | {
        kind: "status";
        status: number;
        retryAfterSeconds?: number;
        retryAfterMs?: number;
      }
    | { kind: "network" };
  reset(): void;
}

function createFakeApi(): FakeApi {
  const api: FakeApi = {
    seen: [],
    next: { kind: "view" },
    reset() {
      api.seen.length = 0;
      api.next = { kind: "view" };
    },
  };
  return api;
}

function serve(port: number, api: FakeApi): Promise<Server> {
  const server = createServer((request, response) => {
    const url = request.url ?? "/";
    const [path] = url.split("?");
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Security-Policy": sessionCsp,
          "Cache-Control": "no-store, no-transform",
          ...headers,
        });
        response.end(JSON.stringify(body));
      };
      if (path === "/session/exercise" || path === "/session/attempts") {
        api.seen.push({
          url,
          ...(typeof request.headers["authorization"] === "string"
            ? { authorization: request.headers["authorization"] }
            : {}),
          ...(typeof request.headers["idempotency-key"] === "string"
            ? { idempotencyKey: request.headers["idempotency-key"] }
            : {}),
          body: raw === "" ? undefined : JSON.parse(raw),
        });
        const mode = api.next;
        if (mode.kind === "load_failed") {
          send(503, {
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: "later",
              request_id: "req-503",
              retryable: true,
            },
          });
          return;
        }
        if (mode.kind === "unsupported") {
          send(200, {
            data: {
              exercise: {
                meta: { type: "short_writing", exercise_id: exerciseId },
                exercise: [{ questions_no: 1, question_text: "Write." }],
              },
              attempts: [],
              expires_at: "2027-01-01T00:00:00.000Z",
            },
            meta: { request_id: "req-unsupported" },
          });
          return;
        }
        if (mode.kind === "network") {
          // A destroyed socket makes the browser replay the POST, which would
          // read as two attempts. A 502 marked retryable is one failure whose
          // outcome the bundle cannot read: unknown, so it may retry.
          send(502, { error: { code: "BAD_GATEWAY", message: "gone", request_id: "req-x", retryable: true } });
          return;
        }
        if (mode.kind === "status") {
          // The body carries the milliseconds when the test means a long wait;
          // otherwise the Retry-After header in seconds is the only signal.
          const retryAfterMs =
            mode.retryAfterSeconds === undefined
              ? 86_400_000
              : mode.retryAfterMs ?? mode.retryAfterSeconds * 1000;
          send(
            mode.status,
            {
              error: {
                code: mode.status === 429 ? "ATTEMPT_LIMIT" : "SESSION_ENDED",
                message: "no",
                request_id: "req-1",
                retryable: mode.status !== 401,
                ...(mode.status === 429 ? { retry_after_ms: retryAfterMs } : {}),
              },
            },
            mode.retryAfterSeconds
              ? { "Retry-After": String(mode.retryAfterSeconds) }
              : {}
          );
          return;
        }
        if (mode.kind === "attempt") {
          send(200, {
            data: {
              attempt_id: "a1",
              exercise_id: exerciseId,
              completed_at: null,
              server_receipt_time: "2026-12-26T00:00:01Z",
              status: "verified",
              score: { correct_count: mode.correct, total: mode.total },
            },
            meta: { request_id: "req-2" },
          });
          return;
        }
        send(200, {
          data: {
            exercise: {
              meta: {
                type: currentType,
                exercise_id: exerciseId,
                instruction: "Choose the right answer.",
              },
              exercise: currentExercise,
            },
            attempts: [],
            expires_at: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
          },
          meta: { request_id: "req-0" },
        });
        return;
      }
      const name = (path ?? "/").replace(/^\/|$/g, "");
      const file = name === "" ? "index.html" : name;
      try {
        const body = readFileSync(join(bundleDir, file));
        response.writeHead(200, {
          "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
          "Content-Security-Policy": sessionCsp,
          "Cache-Control": "no-store, no-transform",
        });
        response.end(body);
      } catch {
        response.writeHead(404).end();
      }
    });
  });
  return new Promise((done) =>
    server.listen(port, "127.0.0.1", () => done(server))
  );
}

/** The exercise the fake API serves, replaced per test. */
let currentType: ExerciseType = "multiple_choice_single";
let currentExercise: SnapshotQuestion[] = [];

const parentHtml = `<!doctype html>
<body style="margin:0">
  <iframe id="frame" style="width:600px;height:500px"></iframe>
  <script>
    window.received = [];
    window.addEventListener("message", (event) => {
      window.received.push({ origin: event.origin, data: event.data });
    });
    window.loadFrame = (url) => {
      const frame = document.getElementById("frame");
      return new Promise((done) => {
        frame.addEventListener("load", () => done(), { once: true });
        frame.src = url;
      });
    };
  <\/script>
</body>`;

let bundleServer: Server;
let parentServer: Server;
const api = createFakeApi();

test.beforeAll(async () => {
  bundleServer = await serve(Number(new URL(bundleOrigin).port), api);
  parentServer = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(parentHtml);
  });
  await new Promise<void>((done) =>
    parentServer.listen(Number(new URL(parentOrigin).port), "127.0.0.1", () => done())
  );
});

test.afterAll(async () => {
  await Promise.all(
    [bundleServer, parentServer].map(
      (server) => new Promise<void>((done) => server.close(() => done()))
    )
  );
});

interface Received {
  origin: string;
  data: Record<string, unknown> & { type?: string };
}

function received(page: Page): Promise<Received[]> {
  return page.evaluate(
    () => (window as unknown as { received: Received[] }).received
  );
}

function sessionUrl(fragment = `#token=${token}`): string {
  return (
    `${bundleOrigin}/?e=${exerciseId}&parent=${encodeURIComponent(parentOrigin)}` +
    `&mode=session${fragment}`
  );
}

/** Loads the frame and waits for the bundle's own exercise request. */
async function openSession(page: Page, url = sessionUrl()): Promise<FrameLocator> {
  await page.goto(parentOrigin);
  await page.evaluate(
    (target) => (window as unknown as { loadFrame(url: string): Promise<void> }).loadFrame(target),
    url
  );
  // The exercise request is the proof the bundle ran; waiting for it keeps a
  // slow first load from being read as a failure.
  await expect
    .poll(() => api.seen.some((item) => item.url.startsWith("/session/exercise")), {
      timeout: 15_000,
    })
    .toBe(true);
  return page.frameLocator("#frame");
}

function exerciseFor(type: ExerciseType): { type: ExerciseType; exercise: SnapshotQuestion[] } {
  const vector = vectorFile.objective.find((item) => item.type === type)!;
  return {
    type,
    exercise: vector.data.exercise.map((question) => {
      const safe = { ...question };
      delete safe.correct;
      delete safe.explanation;
      return safe;
    }),
  };
}

function serveExercise(type: ExerciseType): void {
  const chosen = exerciseFor(type);
  currentType = chosen.type;
  currentExercise = chosen.exercise;
}

/** Checks option A of the first question; the fixture reuses the label later. */
async function checkFirstOption(view: FrameLocator): Promise<void> {
  const section = view
    .locator("section.question")
    .filter({ has: view.getByRole("heading", { name: "Question 1" }) });
  await section.getByLabel("A. is", { exact: true }).check();
}

/** Clicks Submit and waits for the fake API to have the attempt. */
async function submitAndWait(view: FrameLocator): Promise<void> {
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect.poll(() => api.seen.filter((item) => item.url.startsWith("/session/attempts")).length).toBe(1);
}

async function answerFromVector(
  view: FrameLocator,
  type: ExerciseType,
  questions: SnapshotQuestion[],
  answers: Record<string, unknown>
): Promise<void> {
  for (const [key, value] of Object.entries(answers)) {
    const questionNo = Number(key);
    const question = questions.find((item) => item.questions_no === questionNo);
    if (!question) {
      throw new Error(`missing vector question ${key}`);
    }
    const section = view
      .locator("section.question")
      .filter({ has: view.getByRole("heading", { name: `Question ${questionNo}` }) });
    if (type === "multiple_choice_single" || type === "multiple_choice_multiple") {
      const options = question.options as Record<string, string>;
      for (const selection of Array.isArray(value) ? value : [value]) {
        await section.getByLabel(`${String(selection)}. ${options[String(selection)]}`, { exact: true }).check();
      }
      continue;
    }
    if (type === "choose_from_list") {
      await section.getByLabel(String(value), { exact: true }).check();
      continue;
    }
    if (type === "gap_filling") {
      await section
        .getByRole("textbox", { name: `Answer for question ${questionNo}` })
        .fill(String(value));
      continue;
    }
    if (type === "annotation") {
      const buttons = section.locator("button.word");
      const spans = value as Array<{ start: number; end: number }>;
      if (spans.length === 0) {
        await buttons.first().click();
        await buttons.first().click();
        await buttons.first().click();
        continue;
      }
      const text = question.text_for_annotation ?? "";
      const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)];
      for (const span of spans) {
        const selected = words.flatMap((word, index) => {
          const start = word.index ?? -1;
          return start >= span.start && start + word[0].length <= span.end ? [index] : [];
        });
        await buttons.nth(selected[0]!).click();
        await buttons.nth(selected.at(-1)!).click();
      }
      continue;
    }
    if (type === "reorder") {
      const options = question.options as string[];
      for (const selection of value as string[]) {
        const index = Number(selection.charCodeAt(0) - 65);
        await section
          .getByRole("button", { name: `${selection}. ${options[index]}` })
          .click();
      }
    }
  }
}

/** Word starts of the annotation text, in UTF-16 offsets. */
function annotationWords(text: string): Array<{ start: number; end: number }> {
  return [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)].map((word) => ({
    start: word.index ?? 0,
    end: (word.index ?? 0) + word[0].length,
  }));
}

/**
 * The body the controls produce for a vector's answers. Two cases differ from
 * the vector: a shuffled letter order is sent in display order, a cleared
 * `gap_filling` box is not answered at all, and an annotation span snaps to
 * the words the learner clicked, so the grader's trim cannot be relied on.
 */
function expectedBody(
  type: ExerciseType,
  questions: SnapshotQuestion[],
  answers: Record<string, unknown>
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(answers)) {
    const question = questions.find((item) => String(item.questions_no) === key);
    if (!question) {
      throw new Error(`missing vector question ${key}`);
    }
    if (type === "gap_filling" && value === "") {
      continue;
    }
    if (type === "multiple_choice_multiple" && Array.isArray(value)) {
      const options = Object.keys(question.options as Record<string, string>);
      body[key] = [...value]
        .map(String)
        .sort((left, right) => options.indexOf(left) - options.indexOf(right));
      continue;
    }
    if (type === "annotation" && Array.isArray(value)) {
      const words = annotationWords(question.text_for_annotation ?? "");
      body[key] = (value as Array<{ start: number; end: number }>).map((span) => {
        const covered = words.filter(
          (word) => word.start >= span.start && word.end <= span.end
        );
        const first = covered[0];
        const last = covered.at(-1);
        return first && last
          ? { start: first.start, end: last.end }
          : span;
      });
      continue;
    }
    body[key] = value;
  }
  return body;
}

for (const vector of vectorFile.objective) {
  for (const attempt of vector.attempts.filter((item) => item.expect.error === undefined)) {
    test(`opens and completes ${vector.type}: ${attempt.name}`, async ({ page }) => {
      api.reset();
      serveExercise(vector.type);
      const view = await openSession(page);
      await expect(view.locator("#app")).toContainText("Choose the right answer.", {
        timeout: 10_000,
      });
      const questions = exerciseFor(vector.type).exercise;
      await answerFromVector(view, vector.type, questions, attempt.answers);
      api.next = {
        kind: "attempt",
        correct: attempt.expect.correct_count!,
        total: attempt.expect.total!,
      };
      await submitAndWait(view);
      // The total only, and nothing about which questions were correct.
      await expect(view.getByRole("status")).toHaveText(
        `${attempt.expect.correct_count}/${attempt.expect.total} correct`
      );
      const [call] = api.seen.filter((item) => item.url.startsWith("/session/attempts"));
      expect(call!.authorization).toBe(`Bearer ${token}`);
      expect(call!.idempotencyKey).toBeTruthy();
      expect(call!.url).not.toContain(token);
      // The body carries the answers and nothing else.
      expect(Object.keys(call!.body as Record<string, unknown>)).toEqual(["answers"]);
      expect(call!.body).toEqual({
        answers: expectedBody(vector.type, questions, attempt.answers),
      });
    });
  }
}

test("keeps the fragment in place, so a reload reopens the exercise", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  // The bundle leaves the fragment alone, so the frame's own URL still names
  // the token: reloading the frame itself reopens the exercise.
  const frameUrl = () =>
    view
      .locator("body")
      .evaluate(() => window.location.href)
      .catch(() => "");
  await expect.poll(frameUrl).toContain(`#token=${token}`);
  await view.locator("body").evaluate(() => window.location.reload());
  await expect(view.locator("#app")).toContainText("Choose the right answer.", {
    timeout: 15_000,
  });
  await expect.poll(frameUrl).toContain(`#token=${token}`);
});

test("a missing token shows a clear load error and never falls back", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  await page.goto(parentOrigin);
  await page.evaluate(
    (url) => (window as unknown as { loadFrame(url: string): Promise<void> }).loadFrame(url),
    sessionUrl("#token=")
  );
  const view = page.frameLocator("#frame");
  await expect(view.locator("#app")).toContainText("missing its session token");
  expect(api.seen).toHaveLength(0);
  // Setting a valid session URL changes only the fragment, so hashchange must
  // already be registered for recovery to work.
  await page.evaluate(
    (url) => {
      const frame = document.getElementById("frame") as HTMLIFrameElement;
      frame.src = url;
    },
    sessionUrl()
  );
  await expect(view.locator("#app")).toContainText("Choose the right answer.", {
    timeout: 15_000,
  });
  await expect
    .poll(
      () =>
        api.seen.filter((item) => item.url.startsWith("/session/exercise")).length,
      { timeout: 15_000 }
    )
    .toBe(1);
});

test("an expired session keeps the answers and asks the learner to reopen", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await checkFirstOption(view);
  api.next = { kind: "status", status: 401 };
  await submitAndWait(view);
  const status = view.getByRole("status");
  await expect(status).toContainText(/reopen the exercise/i);
  const first = view
    .locator("section.question")
    .filter({ has: view.getByRole("heading", { name: "Question 1" }) });
  await expect(first.getByLabel("A. is", { exact: true })).toBeChecked();
  await expect(view.getByRole("button", { name: "Submit attempt" })).toBeVisible();
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect.poll(() => api.seen.filter((item) => item.url.startsWith("/session/attempts")).length).toBe(1);
});

test("a failed submit retried with the same answers reuses its key", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await checkFirstOption(view);
  api.next = { kind: "network" };
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect(view.getByRole("status")).toContainText(/could not reach|try again/i);
  const afterFailure = api.seen.filter((item) =>
    item.url.startsWith("/session/attempts")
  );
  api.next = { kind: "attempt", correct: 1, total: 1 };
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect(view.getByRole("status")).toContainText("1/1 correct");
  const attempts = api.seen.filter((item) => item.url.startsWith("/session/attempts"));
  expect(afterFailure).toHaveLength(1);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]!.idempotencyKey).toBe(afterFailure[0]!.idempotencyKey);
});

test("a failed load offers a button that tries again", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  // The load itself fails once, so the learner gets a message and a button
  // that tries again rather than an empty frame.
  api.next = { kind: "load_failed" };
  await page.goto(parentOrigin);
  await page.evaluate(
    (url) => (window as unknown as { loadFrame(url: string): Promise<void> }).loadFrame(url),
    sessionUrl()
  );
  const failed = page.frameLocator("#frame");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  api.next = { kind: "view" };
  await failed.getByRole("button", { name: "Try again" }).click();
  const view = page.frameLocator("#frame");
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
});

test("an unsupported exercise type says it cannot be opened here", async ({ page }) => {
  api.reset();
  api.next = { kind: "unsupported" };
  await page.goto(parentOrigin);
  await page.evaluate(
    (url) => (window as unknown as { loadFrame(url: string): Promise<void> }).loadFrame(url),
    sessionUrl()
  );
  const view = page.frameLocator("#frame");
  await expect(view.locator("#app")).toContainText(
    "This exercise cannot be opened here."
  );
  await expect(view.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("a rate limit says how long to wait, in plain English", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await checkFirstOption(view);
  api.next = { kind: "status", status: 429, retryAfterSeconds: 3600 };
  await submitAndWait(view);
  const status = view.getByRole("status");
  // The cause is never named, because the same code answers the per-minute
  // limits; the wait is.
  await expect(status).toContainText("Too many attempts right now.");
  await expect(status).toContainText("60 minutes");
  await expect(status).not.toContainText("429");
  await expect(status).not.toContainText("ATTEMPT_LIMIT");
});

test("ignores a parent init and sends only resize and attempt.completed", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await page.evaluate(
    (origin) => {
      const frame = document.getElementById("frame") as HTMLIFrameElement;
      frame.contentWindow!.postMessage(
        {
          protocol: "wispace-micro",
          version: 1,
          type: "init",
          message_id: "11111111-1111-4111-8111-111111111111",
          revision: 1,
          payload: {
            data: {
              meta: { type: "multiple_choice_single", instruction: "HIJACK" },
              exercise: [
                { questions_no: 1, question_text: "HIJACK", options: { A: "HIJACK" } },
              ],
            },
          },
        },
        origin
      );
    },
    bundleOrigin
  );
  await expect(view.locator("#app")).not.toContainText("HIJACK");
  await checkFirstOption(view);
  api.next = { kind: "attempt", correct: 1, total: 1 };
  await submitAndWait(view);
  await expect(view.getByRole("status")).toContainText("1/1 correct");
  const after = (await received(page)).map((item) => item.data);
  // The whole set the host receives: no `ready`, and nothing else.
  const types = [...new Set(after.map((item) => String(item["type"])))].sort();
  expect(types).toEqual(["attempt.completed", "resize"]);
  const completed = after.filter((item) => item["type"] === "attempt.completed");
  expect(completed).toHaveLength(1);
  expect(Object.keys(completed[0]!.payload as Record<string, unknown>)).toEqual([
    "exercise_id",
    "attempt_id",
  ]);
});

test("a new session URL in the same frame reopens the exercise", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const first = await openSession(page);
  await expect(first.locator("#app")).toContainText("Choose the right answer.");
  const loadsBefore = api.seen.filter((item) =>
    item.url.startsWith("/session/exercise")
  ).length;
  expect(loadsBefore).toBe(1);
  // Two session URLs differ only in the fragment, so only the hash change
  // tells the frame that a new exercise arrived.
  await page.evaluate(
    (url) => {
      const frame = document.getElementById("frame") as HTMLIFrameElement;
      frame.src = url;
    },
    sessionUrl("#token=second-token-value")
  );
  await expect(first.locator("#app")).toContainText("Choose the right answer.", {
    timeout: 15_000,
  });
  // The document reloaded, so the exercise was fetched again.
  await expect
    .poll(
      () =>
        api.seen.filter((item) => item.url.startsWith("/session/exercise")).length,
      { timeout: 15_000 }
    )
    .toBe(2);
});

test("never puts the token in a message, a request URL or the page text", async ({ page }) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await checkFirstOption(view);
  api.next = { kind: "attempt", correct: 1, total: 1 };
  await submitAndWait(view);
  await expect(view.getByRole("status")).toContainText("1/1 correct");
  const messages = JSON.stringify(await received(page));
  expect(messages).not.toContain(token);
  for (const call of api.seen) {
    expect(call.url).not.toContain(token);
  }
  const text = await page.locator("body").innerText();
  expect(text).not.toContain(token);
  const frameText = await view.locator("body").innerText();
  expect(frameText).not.toContain(token);
});


