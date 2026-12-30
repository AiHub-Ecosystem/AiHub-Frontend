import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";

import type { ExerciseType, Snapshot, SnapshotQuestion } from "../src/types.js";

const version = readFileSync(
  resolve(__dirname, "..", "VERSION"),
  "utf8"
).trim();
const bundleDir = resolve(__dirname, "..", version);
const bundleOrigin = "http://127.0.0.1:3160";
const parentOrigin = "http://127.0.0.1:3161";
/** ADR-0283 decision 16: session mode adds `connect-src 'self'`. */
const sessionCsp = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors ${parentOrigin}; base-uri 'none'; form-action 'none'`;
const token = "test-token-value";
const exerciseId = "123e4567-e89b-52d3-a456-426614174000";
/** Minimal valid 1x1 transparent PNG so Chromium decodes it natively. */
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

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
        kind: "writing_attempt";
        status: "verified" | "unverified";
        aggregate: number | null;
      }
    | { kind: "grade"; score: number; feedback: string; status?: 200 | 201 }
    | {
        kind: "status";
        status: number;
        code?: string;
        retryable?: boolean;
        retryAfterSeconds?: number;
        retryAfterMs?: number;
      }
    | { kind: "network" };
  /** Controls GET /session/questions/:n/image independently of JSON calls. */
  imageReply:
    | { kind: "ok"; contentType?: string; body?: Buffer }
    | { kind: "delayed"; release?: () => void }
    | { kind: "status"; status: number };
  /** Optionally holds POST /session/attempts until the test releases it. */
  holdAttempt?: { release?: () => void };
  attempts: Array<Record<string, unknown>>;
  reset(): void;
}

function createFakeApi(): FakeApi {
  const api: FakeApi = {
    seen: [],
    next: { kind: "view" },
    imageReply: { kind: "ok" },
    holdAttempt: undefined,
    attempts: [],
    reset() {
      api.seen.length = 0;
      api.next = { kind: "view" };
      api.imageReply = { kind: "ok" };
      api.holdAttempt = undefined;
      api.attempts = [];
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
      const send = (
        status: number,
        body: unknown,
        headers: Record<string, string> = {}
      ) => {
        response.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Security-Policy": sessionCsp,
          "Cache-Control": "no-store, no-transform",
          ...headers,
        });
        response.end(JSON.stringify(body));
      };
      if (path && /^\/session\/questions\/\d+\/image$/.test(path)) {
        api.seen.push({
          url,
          ...(typeof request.headers["authorization"] === "string"
            ? { authorization: request.headers["authorization"] }
            : {}),
          body: undefined,
        });
        const mode = api.imageReply;
        const sendImage = () => {
          if (mode.kind === "status") {
            send(mode.status, {
              error: {
                code: mode.status === 401 ? "UNAUTHORIZED" : "NOT_FOUND",
                message: "unavailable",
                request_id: "req-img",
                retryable: mode.status >= 500,
              },
            });
            return;
          }
          const body = mode.kind === "ok" && mode.body ? mode.body : tinyPng;
          const contentType =
            mode.kind === "ok" && mode.contentType
              ? mode.contentType
              : "image/png";
          response.writeHead(200, {
            "Content-Type": contentType,
            "Content-Security-Policy": sessionCsp,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          response.end(body);
        };
        if (mode.kind === "delayed") {
          mode.release = sendImage;
          return;
        }
        sendImage();
        return;
      }
      if (
        path === "/session/exercise" ||
        path === "/session/attempts" ||
        path === "/session/grades"
      ) {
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
        if (path === "/session/attempts" && api.holdAttempt) {
          const holder = api.holdAttempt;
          api.holdAttempt = undefined;
          const respond = () => {
            const current = api.next;
            if (current.kind === "network") {
              send(502, {
                error: {
                  code: "BAD_GATEWAY",
                  message: "gone",
                  request_id: "req-held",
                  retryable: true,
                },
              });
              return;
            }
            if (current.kind === "writing_attempt") {
              send(200, {
                data: {
                  attempt_id: "wa-held",
                  exercise_id: exerciseId,
                  completed_at: null,
                  server_receipt_time: "2026-12-27T00:00:01Z",
                  status: current.status,
                  score:
                    current.aggregate === null
                      ? null
                      : { aggregate: current.aggregate },
                },
                meta: { request_id: "req-held-ok" },
              });
              return;
            }
            send(200, {
              data: {
                attempt_id: "a-held",
                exercise_id: exerciseId,
                completed_at: null,
                server_receipt_time: "2026-12-27T00:00:01Z",
                status: "unverified",
                score: null,
              },
              meta: { request_id: "req-held-default" },
            });
          };
          holder.release = respond;
          return;
        }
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
                meta: { type: "essay_unknown", exercise_id: exerciseId },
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
          send(502, {
            error: {
              code: "BAD_GATEWAY",
              message: "gone",
              request_id: "req-x",
              retryable: true,
            },
          });
          return;
        }
        if (mode.kind === "status") {
          // The body carries the milliseconds when the test means a long wait;
          // otherwise the Retry-After header in seconds is the only signal.
          const retryAfterMs =
            mode.retryAfterSeconds === undefined
              ? 86_400_000
              : (mode.retryAfterMs ?? mode.retryAfterSeconds * 1000);
          const code =
            mode.code ??
            (mode.status === 429 ? "ATTEMPT_LIMIT" : "SESSION_ENDED");
          send(
            mode.status,
            {
              error: {
                code,
                message: "no",
                request_id: "req-1",
                retryable: mode.retryable ?? mode.status !== 401,
                ...(mode.status === 429
                  ? { retry_after_ms: retryAfterMs }
                  : {}),
              },
            },
            mode.retryAfterSeconds
              ? { "Retry-After": String(mode.retryAfterSeconds) }
              : {}
          );
          return;
        }
        if (mode.kind === "grade" && path === "/session/grades") {
          const parsed =
            raw === "" ? {} : (JSON.parse(raw) as { question_no?: number });
          send(mode.status ?? 201, {
            data: {
              grade_id: "g1",
              exercise_id: exerciseId,
              question_no: parsed.question_no ?? 1,
              score: mode.score,
              feedback: mode.feedback,
              created_at: "2026-12-27T00:00:00.000Z",
            },
            meta: { request_id: "req-grade" },
          });
          return;
        }
        if (mode.kind === "writing_attempt" && path === "/session/attempts") {
          send(200, {
            data: {
              attempt_id: mode.aggregate === null ? "wa-null" : "wa-agg",
              exercise_id: exerciseId,
              completed_at: null,
              server_receipt_time: "2026-12-27T00:00:01Z",
              status: mode.status,
              score:
                mode.aggregate === null ? null : { aggregate: mode.aggregate },
            },
            meta: { request_id: "req-wa" },
          });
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
                instruction: currentInstruction,
              },
              exercise: currentExercise,
            },
            attempts: api.attempts,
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
          "Content-Type":
            contentTypes[extname(file)] ?? "application/octet-stream",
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
let currentInstruction = "Choose the right answer.";
let currentExercise: SnapshotQuestion[] = [];

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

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
    const reqUrl = new URL(request.url ?? "/", parentOrigin);
    if (reqUrl.pathname === "/bare") {
      const src = reqUrl.searchParams.get("src") ?? "";
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      // Literally only the iframe tag, with no script in the host page.
      response.end(
        `<!doctype html><body style="margin:0"><iframe src="${escapeHtmlAttr(src)}" style="width:600px;height:600px"></iframe></body>`
      );
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(parentHtml);
  });
  await new Promise<void>((done) =>
    parentServer.listen(Number(new URL(parentOrigin).port), "127.0.0.1", () =>
      done()
    )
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
async function openSession(
  page: Page,
  url = sessionUrl()
): Promise<FrameLocator> {
  await page.goto(parentOrigin);
  await page.evaluate(
    (target) =>
      (
        window as unknown as { loadFrame(url: string): Promise<void> }
      ).loadFrame(target),
    url
  );
  // The exercise request is the proof the bundle ran; waiting for it keeps a
  // slow first load from being read as a failure.
  await expect
    .poll(
      () => api.seen.some((item) => item.url.startsWith("/session/exercise")),
      {
        timeout: 15_000,
      }
    )
    .toBe(true);
  return page.frameLocator("#frame");
}

function exerciseFor(type: ExerciseType): {
  type: ExerciseType;
  exercise: SnapshotQuestion[];
} {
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
  currentInstruction = "Choose the right answer.";
  currentExercise = chosen.exercise;
}

/** Opens the session inside a host page that contains only the iframe tag. */
async function openBareSession(
  page: Page,
  url = sessionUrl()
): Promise<FrameLocator> {
  await page.goto(`${parentOrigin}/bare?src=${encodeURIComponent(url)}`);
  await expect
    .poll(
      () => api.seen.some((item) => item.url.startsWith("/session/exercise")),
      {
        timeout: 15_000,
      }
    )
    .toBe(true);
  return page.frameLocator("iframe");
}

function serveWriting(
  type: "short_writing" | "long_writing",
  options: {
    hasImage?: boolean;
    leakExternalUrl?: boolean;
    attempts?: Array<Record<string, unknown>>;
  } = {}
): void {
  currentType = type;
  currentInstruction = "Write your answer.";
  currentExercise = [
    {
      questions_no: 1,
      question_text: "Describe the chart showing water usage.",
      has_image: options.hasImage ?? false,
      ...(options.leakExternalUrl
        ? { question_image: "http://127.0.0.1:3199/should-never-load.png" }
        : {}),
    },
  ];
  api.attempts = options.attempts ?? [];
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
  await expect
    .poll(
      () =>
        api.seen.filter((item) => item.url.startsWith("/session/attempts"))
          .length
    )
    .toBe(1);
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
    const section = view.locator("section.question").filter({
      has: view.getByRole("heading", { name: `Question ${questionNo}` }),
    });
    if (
      type === "multiple_choice_single" ||
      type === "multiple_choice_multiple"
    ) {
      const options = question.options as Record<string, string>;
      for (const selection of Array.isArray(value) ? value : [value]) {
        await section
          .getByLabel(`${String(selection)}. ${options[String(selection)]}`, {
            exact: true,
          })
          .check();
      }
      continue;
    }
    if (type === "choose_from_list") {
      await section
        .getByRole("combobox", { name: `Answer for question ${questionNo}` })
        .click();
      await section
        .getByRole("option", { name: String(value), exact: true })
        .click();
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
          return start >= span.start && start + word[0].length <= span.end
            ? [index]
            : [];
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
    const question = questions.find(
      (item) => String(item.questions_no) === key
    );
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
      body[key] = (value as Array<{ start: number; end: number }>).map(
        (span) => {
          const covered = words.filter(
            (word) => word.start >= span.start && word.end <= span.end
          );
          const first = covered[0];
          const last = covered.at(-1);
          return first && last ? { start: first.start, end: last.end } : span;
        }
      );
      continue;
    }
    body[key] = value;
  }
  return body;
}

for (const vector of vectorFile.objective) {
  for (const attempt of vector.attempts.filter(
    (item) => item.expect.error === undefined
  )) {
    test(`opens and completes ${vector.type}: ${attempt.name}`, async ({
      page,
    }) => {
      api.reset();
      serveExercise(vector.type);
      const view = await openSession(page);
      await expect(view.locator("#app")).toContainText(
        "Choose the right answer.",
        {
          timeout: 10_000,
        }
      );
      const questions = exerciseFor(vector.type).exercise;
      await answerFromVector(view, vector.type, questions, attempt.answers);
      api.next = {
        kind: "attempt",
        correct: attempt.expect.correct_count!,
        total: attempt.expect.total!,
      };
      await submitAndWait(view);
      // The total only, and nothing about which questions were correct.
      const total = attempt.expect.total!;
      const correctCount = attempt.expect.correct_count!;
      const expectedPct =
        total > 0 ? Math.round((correctCount / total) * 100) : 0;
      const expectedNoun = total === 1 ? "question" : "questions";
      const resultStatus = view.getByRole("status");
      await expect(resultStatus).toHaveCount(1);
      await expect(view.locator("#notice")).toBeHidden();
      await expect(view.locator("#notice")).toHaveText("");
      await expect(resultStatus).toContainText(`${expectedPct}%`);
      await expect(resultStatus).toContainText(
        `You answered ${correctCount}/${total} ${expectedNoun} correctly`
      );
      await expect(view.locator(".score-ring-value")).toHaveText(
        `${expectedPct}%`
      );
      await expect(view.locator(".score-banner-text")).toHaveText(
        `You answered ${correctCount}/${total} ${expectedNoun} correctly`
      );
      await expect(view.getByRole("button", { name: "Retry" })).toBeVisible();
      const [call] = api.seen.filter((item) =>
        item.url.startsWith("/session/attempts")
      );
      expect(call!.authorization).toBe(`Bearer ${token}`);
      expect(call!.idempotencyKey).toBeTruthy();
      expect(call!.url).not.toContain(token);
      // The body carries the answers and nothing else.
      expect(Object.keys(call!.body as Record<string, unknown>)).toEqual([
        "answers",
      ]);
      expect(call!.body).toEqual({
        answers: expectedBody(vector.type, questions, attempt.answers),
      });
    });
  }
}

test("keeps the fragment in place, so a reload reopens the exercise", async ({
  page,
}) => {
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

test("a missing token shows a clear load error and never falls back", async ({
  page,
}) => {
  api.reset();
  serveExercise("multiple_choice_single");
  await page.goto(parentOrigin);
  await page.evaluate(
    (url) =>
      (
        window as unknown as { loadFrame(url: string): Promise<void> }
      ).loadFrame(url),
    sessionUrl("#token=")
  );
  const view = page.frameLocator("#frame");
  await expect(view.locator("#app")).toContainText("missing its session token");
  expect(api.seen).toHaveLength(0);
  // Setting a valid session URL changes only the fragment, so hashchange must
  // already be registered for recovery to work.
  await page.evaluate((url) => {
    const frame = document.getElementById("frame") as HTMLIFrameElement;
    frame.src = url;
  }, sessionUrl());
  await expect(view.locator("#app")).toContainText("Choose the right answer.", {
    timeout: 15_000,
  });
  await expect
    .poll(
      () =>
        api.seen.filter((item) => item.url.startsWith("/session/exercise"))
          .length,
      { timeout: 15_000 }
    )
    .toBe(1);
});

test("an expired session keeps the answers and asks the learner to reopen", async ({
  page,
}) => {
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
  await expect(
    view.getByRole("button", { name: "Submit attempt" })
  ).toBeVisible();
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect
    .poll(
      () =>
        api.seen.filter((item) => item.url.startsWith("/session/attempts"))
          .length
    )
    .toBe(1);
});

test("a failed submit retried with the same answers reuses its key", async ({
  page,
}) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await checkFirstOption(view);
  api.next = { kind: "network" };
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect(view.getByRole("status")).toContainText(
    /could not reach|try again/i
  );
  const afterFailure = api.seen.filter((item) =>
    item.url.startsWith("/session/attempts")
  );
  api.next = { kind: "attempt", correct: 1, total: 1 };
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect(view.getByRole("status")).toHaveCount(1);
  await expect(view.locator("#notice")).toBeHidden();
  await expect(view.getByRole("status")).toContainText(
    "You answered 1/1 question correctly"
  );
  const attempts = api.seen.filter((item) =>
    item.url.startsWith("/session/attempts")
  );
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
    (url) =>
      (
        window as unknown as { loadFrame(url: string): Promise<void> }
      ).loadFrame(url),
    sessionUrl()
  );
  const failed = page.frameLocator("#frame");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  api.next = { kind: "view" };
  await failed.getByRole("button", { name: "Try again" }).click();
  const view = page.frameLocator("#frame");
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
});

test("an unsupported exercise type says it cannot be opened here", async ({
  page,
}) => {
  api.reset();
  api.next = { kind: "unsupported" };
  await page.goto(parentOrigin);
  await page.evaluate(
    (url) =>
      (
        window as unknown as { loadFrame(url: string): Promise<void> }
      ).loadFrame(url),
    sessionUrl()
  );
  const view = page.frameLocator("#frame");
  await expect(view.locator("#app")).toContainText(
    "This exercise cannot be opened here."
  );
  await expect(view.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("a rate limit says how long to wait, in plain English", async ({
  page,
}) => {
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

test("ignores a parent init and sends only resize and attempt.completed", async ({
  page,
}) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await page.evaluate((origin) => {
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
              {
                questions_no: 1,
                question_text: "HIJACK",
                options: { A: "HIJACK" },
              },
            ],
          },
        },
      },
      origin
    );
  }, bundleOrigin);
  await expect(view.locator("#app")).not.toContainText("HIJACK");
  await checkFirstOption(view);
  api.next = { kind: "attempt", correct: 1, total: 1 };
  await submitAndWait(view);
  await expect(view.getByRole("status")).toHaveCount(1);
  await expect(view.locator("#notice")).toBeHidden();
  await expect(view.getByRole("status")).toContainText(
    "You answered 1/1 question correctly"
  );
  const after = (await received(page)).map((item) => item.data);
  // The whole set the host receives: no `ready`, and nothing else.
  const types = [...new Set(after.map((item) => String(item["type"])))].sort();
  expect(types).toEqual(["attempt.completed", "resize"]);
  const completed = after.filter(
    (item) => item["type"] === "attempt.completed"
  );
  expect(completed).toHaveLength(1);
  expect(Object.keys(completed[0]!.payload as Record<string, unknown>)).toEqual(
    ["exercise_id", "attempt_id"]
  );
});

test("a new session URL in the same frame reopens the exercise", async ({
  page,
}) => {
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
  await page.evaluate((url) => {
    const frame = document.getElementById("frame") as HTMLIFrameElement;
    frame.src = url;
  }, sessionUrl("#token=second-token-value"));
  await expect(first.locator("#app")).toContainText(
    "Choose the right answer.",
    {
      timeout: 15_000,
    }
  );
  // The document reloaded, so the exercise was fetched again.
  await expect
    .poll(
      () =>
        api.seen.filter((item) => item.url.startsWith("/session/exercise"))
          .length,
      { timeout: 15_000 }
    )
    .toBe(2);
});

test("never puts the token in a message, a request URL or the page text", async ({
  page,
}) => {
  api.reset();
  serveExercise("multiple_choice_single");
  const view = await openSession(page);
  await expect(view.locator("#app")).toContainText("Choose the right answer.");
  await checkFirstOption(view);
  api.next = { kind: "attempt", correct: 1, total: 1 };
  await submitAndWait(view);
  await expect(view.getByRole("status")).toHaveCount(1);
  await expect(view.locator("#notice")).toBeHidden();
  await expect(view.getByRole("status")).toContainText(
    "You answered 1/1 question correctly"
  );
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

test("bare iframe grades short_writing and long_writing, retries with the same key, and shows writing totals", async ({
  page,
}) => {
  for (const type of ["short_writing", "long_writing"] as const) {
    api.reset();
    serveWriting(type, {
      attempts: [
        {
          attempt_id: "old-1",
          completed_at: null,
          server_receipt_time: "2026-12-26T00:00:01Z",
          status: "verified",
          score: { aggregate: 7.7 },
        },
        {
          attempt_id: "old-2",
          completed_at: null,
          server_receipt_time: "2026-12-26T00:00:02Z",
          status: "unverified",
          score: null,
        },
      ],
    });
    const view = await openBareSession(page);
    await expect(page.locator("script")).toHaveCount(0);
    await expect(view.locator("#app")).toContainText("Write your answer.");
    await expect(view.locator("#history")).toContainText("Average score: 7.7");
    await expect(view.locator("#history")).toContainText(
      "Not fully graded yet"
    );

    const box = view.getByRole("textbox", { name: "Answer for question 1" });
    await box.fill("Water use rose sharply.");
    api.next = { kind: "network" };
    await view.getByRole("button", { name: "Grade answer" }).click();
    await expect(view.getByRole("status")).toContainText(
      /could not|try again/i
    );
    const failedCalls = api.seen.filter(
      (item) => item.url === "/session/grades"
    );
    expect(failedCalls).toHaveLength(1);

    api.next = {
      kind: "grade",
      score: 8,
      feedback:
        "**Strengths:**\n- Clear trend.\n- <img src=x onerror=alert(1)>",
      status: type === "short_writing" ? 201 : 200,
    };
    await view.getByRole("button", { name: "Grade answer" }).click();
    await expect(view.getByRole("status")).toHaveText(
      "Question 1 graded. Score: 8"
    );
    const feedback = view.locator("section.question .feedback");
    await expect(feedback.locator("strong")).toHaveText([
      "Score: 8",
      "Strengths:",
    ]);
    await expect(feedback.getByRole("listitem")).toHaveText([
      "Clear trend.",
      "<img src=x onerror=alert(1)>",
    ]);
    await expect(feedback.locator("img")).toHaveCount(0);

    const gradeCalls = api.seen.filter(
      (item) => item.url === "/session/grades"
    );
    expect(gradeCalls).toHaveLength(2);
    expect(gradeCalls[1]!.idempotencyKey).toBe(failedCalls[0]!.idempotencyKey);
    expect(gradeCalls[1]!.authorization).toBe(`Bearer ${token}`);
    expect(gradeCalls[1]!.url).not.toContain(token);
    expect(gradeCalls[1]!.body).toEqual({
      question_no: 1,
      user_answer: "Water use rose sharply.",
    });

    await box.fill("Water use rose sharply in cities.");
    await view.getByRole("button", { name: "Grade answer" }).click();
    await expect
      .poll(
        () => api.seen.filter((item) => item.url === "/session/grades").length
      )
      .toBe(3);
    const thirdKey = api.seen.filter(
      (item) => item.url === "/session/grades"
    )[2]!.idempotencyKey;
    expect(thirdKey).not.toBe(gradeCalls[1]!.idempotencyKey);

    api.next = {
      kind: "writing_attempt",
      status: "unverified",
      aggregate: null,
    };
    await view.getByRole("button", { name: "Submit attempt" }).click();
    await expect(view.getByRole("status")).toHaveCount(1);
    await expect(view.locator("#notice")).toBeHidden();
    await expect(view.locator("#notice")).toHaveText("");
    await expect(view.getByRole("status")).toContainText(
      "Not fully graded yet"
    );
    await expect(view.getByRole("status")).toContainText("Status: unverified");
    await expect(view.locator(".status-banner")).toContainText(
      "Not fully graded yet"
    );
    await expect(view.locator(".score-ring")).toHaveCount(0);
    await expect(box).toHaveAttribute("readonly", "");
    await expect(box).toHaveValue("Water use rose sharply in cities.");
    await expect(feedback).toBeVisible();

    // Retry clears local answers and feedback, keeps the exercise, and sends a
    // brand-new idempotency key on the next submit.
    const firstSubmitKey = api.seen.filter(
      (item) => item.url === "/session/attempts"
    )[0]!.idempotencyKey;
    await view.getByRole("button", { name: "Retry" }).click();
    await expect(box).toHaveValue("");
    await expect(box).not.toHaveAttribute("readonly", "");
    await expect(view.locator("section.question .feedback")).toHaveCount(0);
    await box.fill("Water use rose sharply in cities.");
    api.next = {
      kind: "writing_attempt",
      status: "verified",
      aggregate: 8.5,
    };
    await view.getByRole("button", { name: "Submit attempt" }).click();
    await expect(view.getByRole("status")).toHaveCount(1);
    await expect(view.locator("#notice")).toBeHidden();
    await expect(view.locator("#notice")).toHaveText("");
    await expect(view.getByRole("status")).toContainText(
      "Your writing scored 8.5/10"
    );
    await expect(view.locator(".score-ring-value")).toHaveText("85%");
    await expect(view.locator(".score-banner-text")).toHaveText(
      "Your writing scored 8.5/10"
    );
    const attemptCalls = api.seen.filter(
      (item) => item.url === "/session/attempts"
    );
    expect(attemptCalls).toHaveLength(2);
    expect(attemptCalls[1]!.idempotencyKey).not.toBe(firstSubmitKey);
    expect(await view.locator("body").innerText()).not.toContain(token);
  }
});

test("bare iframe shows grade limit wait time and quota message while keeping the typed answer", async ({
  page,
}) => {
  api.reset();
  serveWriting("short_writing");
  const view = await openBareSession(page);
  const box = view.getByRole("textbox", { name: "Answer for question 1" });
  await box.fill("My saved draft.");

  api.next = {
    kind: "status",
    status: 429,
    code: "RATE_LIMITED",
    retryAfterSeconds: 3600,
  };
  await view.getByRole("button", { name: "Grade answer" }).click();
  const status = view.getByRole("status");
  await expect(status).toContainText("Too many requests right now.");
  await expect(status).toContainText("60 minutes");
  await expect(status).not.toContainText("429");
  await expect(status).not.toContainText("RATE_LIMITED");
  await expect(box).toHaveValue("My saved draft.");

  api.next = {
    kind: "status",
    status: 429,
    code: "QUOTA_EXCEEDED",
    retryable: false,
    retryAfterMs: 0,
  };
  await view.getByRole("button", { name: "Grade answer" }).click();
  await expect(status).toContainText(/quota/i);
  await expect(status).not.toContainText("QUOTA_EXCEEDED");
  await expect(status).not.toContainText(/too many attempts/i);
  await expect(box).toHaveValue("My saved draft.");
});

test("bare iframe stops grading and submitting on 401 while keeping the typed answer", async ({
  page,
}) => {
  api.reset();
  serveWriting("short_writing");
  const view = await openBareSession(page);
  const box = view.getByRole("textbox", { name: "Answer for question 1" });
  await box.fill("Keep this answer.");

  api.next = { kind: "status", status: 401 };
  await view.getByRole("button", { name: "Grade answer" }).click();
  await expect(view.getByRole("status")).toContainText(/reopen the exercise/i);
  await expect(box).toHaveValue("Keep this answer.");

  await view.getByRole("button", { name: "Grade answer" }).click();
  await view.getByRole("button", { name: "Submit attempt" }).click();
  expect(
    api.seen.filter((item) => item.url === "/session/grades")
  ).toHaveLength(1);
  expect(
    api.seen.filter((item) => item.url === "/session/attempts")
  ).toHaveLength(0);
});

test("bare iframe loads question image independently as a data URL without external requests", async ({
  page,
}) => {
  api.reset();
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (
      !url.startsWith(bundleOrigin) &&
      !url.startsWith(parentOrigin) &&
      !url.startsWith("data:")
    ) {
      externalRequests.push(url);
    }
  });
  serveWriting("short_writing", { hasImage: true, leakExternalUrl: true });
  const delayed: { kind: "delayed"; release?: () => void } = {
    kind: "delayed",
  };
  api.imageReply = delayed;

  const view = await openBareSession(page);
  await expect(view.locator("#app")).toContainText("Write your answer.");
  await expect(view.locator(".question-image")).toContainText("Loading image…");
  // Answering works before the slow image resolves.
  const box = view.getByRole("textbox", { name: "Answer for question 1" });
  await box.fill("Typing while image loads.");
  await expect(box).toHaveValue("Typing while image loads.");

  await expect.poll(() => delayed.release).toBeDefined();
  delayed.release!();

  const img = view.locator("section.question img");
  await expect(img).toBeVisible();
  const src = await img.getAttribute("src");
  expect(src).toMatch(/^data:image\/png;base64,/);
  await expect(img).toHaveAttribute(
    "alt",
    "Describe the chart showing water usage."
  );
  const imageCalls = api.seen.filter(
    (item) => item.url === "/session/questions/1/image"
  );
  expect(imageCalls).toHaveLength(1);
  expect(imageCalls[0]!.authorization).toBe(`Bearer ${token}`);
  expect(imageCalls[0]!.url).not.toContain(token);
  expect(externalRequests).toEqual([]);

  // Cached session image stays rendered after submit and Retry without re-fetching.
  api.next = { kind: "writing_attempt", status: "unverified", aggregate: null };
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect(view.getByRole("button", { name: "Retry" })).toBeVisible();
  await view.getByRole("button", { name: "Retry" }).click();
  await expect(view.locator("section.question img")).toBeVisible();
  expect(
    api.seen.filter((item) => item.url === "/session/questions/1/image")
  ).toHaveLength(1);
});

test("bare iframe shows a placeholder for failed images and still allows answering", async ({
  page,
}) => {
  for (const imageReply of [
    { kind: "status" as const, status: 404 },
    {
      kind: "ok" as const,
      contentType: "image/svg+xml",
      body: Buffer.from("<svg/>"),
    },
  ]) {
    api.reset();
    serveWriting("short_writing", { hasImage: true });
    api.imageReply = imageReply;

    const view = await openBareSession(page);
    await expect(view.locator(".question-image")).toContainText(
      "Image unavailable."
    );
    await expect(view.locator("section.question img")).toHaveCount(0);
    const box = view.getByRole("textbox", { name: "Answer for question 1" });
    await box.fill("Answer despite missing chart.");
    api.next = { kind: "grade", score: 6, feedback: "Good attempt." };
    await view.getByRole("button", { name: "Grade answer" }).click();
    await expect(view.getByRole("status")).toHaveText(
      "Question 1 graded. Score: 6"
    );
  }
});

test("session mode locks answers and blocks duplicate submits while in flight", async ({
  page,
}) => {
  api.reset();
  serveWriting("short_writing");
  const view = await openBareSession(page);
  const box = view.getByRole("textbox", { name: "Answer for question 1" });
  const grade = view.getByRole("button", { name: "Grade answer" });
  const submit = view.getByRole("button", { name: "Submit attempt" });

  await box.fill("In-flight essay draft.");
  const firstHold: { release?: () => void } = {};
  api.holdAttempt = firstHold;
  api.next = { kind: "network" };
  await submit.click();
  await expect.poll(() => firstHold.release).toBeDefined();

  await expect(box).toHaveAttribute("readonly", "");
  await expect(grade).toBeDisabled();
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await submit.click({ force: true });
  expect(
    api.seen.filter((item) => item.url === "/session/attempts")
  ).toHaveLength(1);

  firstHold.release!();
  await expect(view.getByRole("status")).toContainText(/could not|try again/i);
  await expect(box).not.toHaveAttribute("readonly", "");
  await expect(grade).toBeEnabled();
  await expect(submit).toBeEnabled();
  await expect(submit).not.toHaveAttribute("aria-busy", "true");

  await box.fill("Updated essay draft.");
  const secondHold: { release?: () => void } = {};
  api.holdAttempt = secondHold;
  api.next = { kind: "writing_attempt", status: "verified", aggregate: 8 };
  await submit.click();
  await expect.poll(() => secondHold.release).toBeDefined();
  await expect(box).toHaveAttribute("readonly", "");
  secondHold.release!();

  await expect(view.getByRole("status")).toHaveCount(1);
  await expect(view.getByRole("status")).toContainText(
    "Your writing scored 8/10"
  );
  await expect(box).toHaveValue("Updated essay draft.");
  await expect(box).toHaveAttribute("readonly", "");
  const attempts = api.seen.filter((item) => item.url === "/session/attempts");
  expect(attempts).toHaveLength(2);
  expect(attempts[1]!.body).toEqual({
    answers: { "1": "Updated essay draft." },
  });
  expect(attempts[1]!.idempotencyKey).not.toBe(attempts[0]!.idempotencyKey);
});
