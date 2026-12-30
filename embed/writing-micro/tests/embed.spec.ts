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
// Below 32768: Linux hands out higher ports to outgoing connections, so a fixed
// one can already be taken.
const parentOrigin = "http://127.0.0.1:3151";
const bundleOrigin = "http://127.0.0.1:3150";
const foreignOrigin = "http://127.0.0.1:3152";
// ADR-0254 decision 29: the bundle only works if served under this policy.
const csp = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; frame-ancestors ${parentOrigin}; base-uri 'none'; form-action 'none'`;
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
      expect: {
        error?: string;
        correct_count?: number;
        total?: number;
      };
    }>;
  }>;
};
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

function received(page: Page): Promise<Received[]> {
  return page.evaluate(
    () => (window as unknown as { received: Received[] }).received
  );
}

async function openBundle(
  page: Page,
  declaredParent: string = parentOrigin
): Promise<FrameLocator> {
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
  page: Page,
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
  view: FrameLocator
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
  page: Page,
  view: FrameLocator
): Promise<Record<string, unknown>> {
  await view.getByRole("button", { name: "Submit attempt" }).click();
  const submitted = (item: Received) =>
    item.data.type === "attempt.submit.request";
  await expect
    .poll(async () => (await received(page)).find(submitted))
    .toBeDefined();
  const submit = (await received(page)).find(submitted)!.data as {
    payload: { answers: Record<string, unknown> };
  };
  return submit.payload.answers;
}

function answersInDisplayOrder(
  type: ExerciseType,
  questions: SnapshotQuestion[],
  answers: Record<string, unknown>
): Record<string, unknown> {
  if (type !== "multiple_choice_multiple" && type !== "annotation") {
    return answers;
  }
  return Object.fromEntries(
    Object.entries(answers).map(([key, value]) => {
      const question = questions.find(
        (item) => String(item.questions_no) === key
      );
      if (!Array.isArray(value) || !question) {
        return [key, value];
      }
      if (type === "annotation") {
        const matches = [
          ...(question.text_for_annotation ?? "").matchAll(
            /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu
          ),
        ];
        return [
          key,
          (value as Array<{ start: number; end: number }>).map((span) => {
            const selected = matches.filter((word) => {
              const start = word.index ?? -1;
              return start >= span.start && start + word[0].length <= span.end;
            });
            const first = selected[0];
            const last = selected.at(-1);
            if (!first || !last) {
              throw new Error(`annotation span has no selected word in ${key}`);
            }
            return {
              start: first.index ?? 0,
              end: (last.index ?? 0) + last[0].length,
            };
          }),
        ];
      }
      if (Array.isArray(question.options)) {
        return [key, value];
      }
      const optionOrder = Object.keys(question.options ?? {});
      return [
        key,
        [...value].sort(
          (left, right) =>
            optionOrder.indexOf(String(left)) -
            optionOrder.indexOf(String(right))
        ),
      ];
    })
  );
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
    if (!question) throw new Error(`missing vector question ${key}`);
    const section = view.locator("section.question").filter({
      has: view.getByRole("heading", { name: `Question ${questionNo}` }),
    });

    if (
      type === "multiple_choice_single" ||
      type === "multiple_choice_multiple"
    ) {
      const options = question.options;
      if (!options || Array.isArray(options)) {
        throw new Error(`missing choice options for question ${key}`);
      }
      const selections = Array.isArray(value) ? value : [value];
      for (const selection of selections) {
        const letter = String(selection);
        await section
          .getByLabel(`${letter}. ${options[letter]}`, { exact: true })
          .check();
      }
      continue;
    }

    if (type === "choose_from_list") {
      if (!Array.isArray(question.options)) {
        throw new Error(`missing list options for question ${key}`);
      }
      await section
        .getByRole("combobox", { name: `Answer for question ${questionNo}` })
        .click();
      await section
        .getByRole("option", { name: String(value), exact: true })
        .click();
      continue;
    }

    if (type === "gap_filling") {
      const input = section.getByRole("textbox", {
        name: `Answer for question ${questionNo}`,
      });
      await input.fill(String(value) || " ");
      if (value === "") await input.fill("");
      continue;
    }

    if (type === "annotation") {
      const buttons = section.locator("button.word");
      if (!Array.isArray(value)) {
        throw new Error(`invalid annotation vector for question ${key}`);
      }
      if (value.length === 0) {
        await buttons.first().click();
        await buttons.first().click();
        await buttons.first().click();
        continue;
      }
      const text = question.text_for_annotation ?? "";
      const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)];
      for (const span of value as Array<{ start: number; end: number }>) {
        const selected = words.flatMap((word, index) => {
          const start = word.index ?? -1;
          return start >= span.start && start + word[0].length <= span.end
            ? [index]
            : [];
        });
        if (selected.length === 0) {
          throw new Error(`annotation span does not select a word in ${key}`);
        }
        await buttons.nth(selected[0]!).click();
        await buttons.nth(selected.at(-1)!).click();
      }
      continue;
    }

    if (type === "reorder") {
      if (!Array.isArray(question.options) || !Array.isArray(value)) {
        throw new Error(`invalid reorder vector for question ${key}`);
      }
      for (const selection of value) {
        const index = Number(String(selection).charCodeAt(0) - 65);
        const option = question.options[index];
        if (typeof option !== "string") {
          throw new Error(`unknown reorder option ${String(selection)}`);
        }
        await section
          .getByRole("button", { name: `${String(selection)}. ${option}` })
          .click();
      }
    }
  }
}

for (const vector of vectorFile.objective) {
  for (const attempt of vector.attempts.filter(
    (item) => item.expect.error === undefined
  )) {
    test(`renders verified result for ${vector.type}: ${attempt.name}`, async ({
      page,
    }) => {
      const view = await openBundle(page);
      const exerciseId = "123e4567-e89b-52d3-a456-426614174000";
      const questions = vector.data.exercise.map((question) => {
        const safeQuestion = { ...question };
        delete safeQuestion.correct;
        delete safeQuestion.explanation;
        return safeQuestion;
      });
      const snapshot = {
        ...vector.data,
        meta: { ...vector.data.meta, exercise_id: exerciseId },
        exercise: questions,
      };
      await postToBundle(page, {
        ...initMessage,
        message_id: "11111111-1111-4111-8111-111111111111",
        payload: { data: snapshot },
      });

      await answerFromVector(view, vector.type, questions, attempt.answers);
      const answers = await submittedAnswers(page, view);
      expect(answers).toEqual(
        answersInDisplayOrder(vector.type, questions, attempt.answers)
      );

      const submitted = (await received(page)).find(
        (item) => item.data.type === "attempt.submit.request"
      )!.data as { message_id: string };
      const { correct_count: correctCount, total } = attempt.expect;
      if (correctCount === undefined || total === undefined) {
        throw new Error(`missing score in vector ${attempt.name}`);
      }
      await postToBundle(page, {
        protocol: "wispace-micro",
        version: 1,
        type: "attempt.submit.result",
        message_id: "33333333-3333-4333-8333-333333333333",
        correlation_id: submitted.message_id,
        revision: 1,
        payload: {
          attempt_id: "223e4567-e89b-52d3-a456-426614174000",
          correct_count: correctCount,
          total,
          status: "verified",
        },
      });

      const expectedPct =
        total > 0 ? Math.round((correctCount / total) * 100) : 0;
      const expectedNoun = total === 1 ? "question" : "questions";
      const resultStatus = view.getByRole("status");
      await expect(resultStatus).toHaveCount(1);
      await expect(resultStatus).toBeVisible();
      await expect(view.locator("#notice")).toBeHidden();
      await expect(view.locator("#notice")).toHaveText("");
      await expect(resultStatus).toContainText(`${expectedPct}%`);
      await expect(resultStatus).toContainText(
        `You answered ${correctCount}/${total} ${expectedNoun} correctly`
      );
      await expect(view.locator(".score-banner")).toBeVisible();
      await expect(view.locator(".score-ring-value")).toHaveText(
        `${expectedPct}%`
      );
      await expect(view.locator(".score-banner-text")).toHaveText(
        `You answered ${correctCount}/${total} ${expectedNoun} correctly`
      );
      await expect(view.locator(".trophy-icon")).toHaveCount(1);
      await expect(view.getByRole("button", { name: "Retry" })).toBeVisible();
      await expect(
        view.getByRole("button", { name: "Submit attempt" })
      ).toHaveCount(0);
      await expect(view.locator("#app")).not.toContainText("Explanation:");
      await expect(view.locator("#app")).not.toContainText("Correct answer");
    });
  }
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

test("grader feedback sits under its question, stays text and survives a submit", async ({
  page,
}) => {
  const view = await openBundle(page);
  await postToBundle(page, hintsMessage);
  await view
    .getByRole("textbox", { name: "Answer for question 1" })
    .fill("Rice is a staple food.");
  await view.getByRole("button", { name: "Grade answer" }).first().click();
  const graded = (item: Received) => item.data.type === "grade.request";
  await expect
    .poll(async () => (await received(page)).find(graded))
    .toBeDefined();
  const request = (await received(page)).find(graded)!.data as {
    message_id: string;
  };
  await postToBundle(page, {
    protocol: "wispace-micro",
    version: 1,
    type: "grade.result",
    message_id: "55555555-5555-4555-8555-555555555555",
    correlation_id: request.message_id,
    revision: 1,
    payload: {
      question_no: 1,
      score: 5,
      comment: "**Strengths:**\n- Clear.\n- <img src=x onerror=alert(1)>",
    },
  });

  const status = view.getByRole("status");
  await expect(status).toHaveText("Question 1 graded. Score: 5");
  const sections = view.locator("section.question");
  const feedback = sections.first().locator(".feedback");
  const expectFeedback = async () => {
    await expect(feedback.locator("strong")).toHaveText([
      "Score: 5",
      "Strengths:",
    ]);
    await expect(feedback.getByRole("listitem")).toHaveText([
      "Clear.",
      "<img src=x onerror=alert(1)>",
    ]);
  };
  await expectFeedback();
  await expect(feedback.locator("img")).toHaveCount(0);
  await expect(sections.last().locator(".feedback")).toHaveCount(0);

  await submittedAnswers(page, view);
  const submitted = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { message_id: string };
  await postToBundle(page, {
    protocol: "wispace-micro",
    version: 1,
    type: "attempt.submit.result",
    message_id: "77777777-7777-4777-8777-777777777777",
    correlation_id: submitted.message_id,
    revision: 1,
    payload: { status: "unverified" },
  });
  await expect(status).toHaveCount(1);
  await expect(status).toContainText("Status: unverified");
  await expect(view.locator("#notice")).toBeHidden();
  await expect(view.locator("#notice")).toHaveText("");
  await expect(view.locator(".status-banner")).toContainText(
    "Status: unverified"
  );
  await expect(view.locator(".score-banner")).toHaveCount(0);
  await expect(view.locator(".score-ring")).toHaveCount(0);
  await expect(view.locator(".trophy-icon")).toHaveCount(0);
  await expect(
    view.getByRole("textbox", { name: "Answer for question 1" })
  ).toHaveAttribute("readonly", "");
  await expect(
    view.getByRole("textbox", { name: "Answer for question 1" })
  ).toHaveValue("Rice is a staple food.");
  await expect(view.getByRole("button", { name: "Grade answer" })).toHaveCount(
    0
  );
  await expectFeedback();

  // Retry clears local answers and feedback, keeps the same exercise, and
  // sends a fresh idempotency key on the next submit.
  const firstSubmitKey = (
    (await received(page)).find(
      (item) => item.data.type === "attempt.submit.request"
    )!.data as { payload: { idempotency_key: string } }
  ).payload.idempotency_key;
  await view.getByRole("button", { name: "Retry" }).click();
  await expect(view.locator(".status-banner")).toHaveCount(0);
  await expect(view.locator(".feedback")).toHaveCount(0);
  const firstBox = view.getByRole("textbox", { name: "Answer for question 1" });
  await expect(firstBox).toHaveValue("");
  await expect(firstBox).not.toHaveAttribute("readonly", "");
  await expect(view.locator("#app")).toContainText("Write about food.");
  await firstBox.fill("Rice is a staple food.");
  await view.getByRole("button", { name: "Submit attempt" }).click();
  await expect
    .poll(
      async () =>
        (await received(page)).filter(
          (item) => item.data.type === "attempt.submit.request"
        ).length
    )
    .toBe(2);
  const secondSubmitKey = (
    (await received(page)).filter(
      (item) => item.data.type === "attempt.submit.request"
    )[1]!.data as { payload: { idempotency_key: string } }
  ).payload.idempotency_key;
  expect(secondSubmitKey).not.toBe(firstSubmitKey);
});

test("writing verified aggregate renders out of 10 with score ring and no leaked secrets", async ({
  page,
}) => {
  const cspViolations: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /content security policy/i.test(msg.text())) {
      cspViolations.push(msg.text());
    }
  });
  const view = await openBundle(page);
  await postToBundle(page, {
    ...hintsMessage,
    message_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    payload: {
      variant: "standalone",
      exercise_id: "323e4567-e89b-42d3-a456-426614174000",
      meta: { type: "long_writing", instruction: "Write an essay." },
      exercise: [
        {
          questions_no: 1,
          question_text: "Describe the chart.",
          question_image:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          explanation: "SECRET_EXPLANATION",
          correct: {
            sample_answer: "SECRET_SAMPLE",
            ai_grading_rubric: "SECRET_RUBRIC",
          },
        },
      ],
      attempts: [],
    },
  });
  await view
    .getByRole("textbox", { name: "Answer for question 1" })
    .fill("One two three four.");
  await expect(view.locator(".word-count")).toContainText("Total words: 4");

  // Zoom lightbox traps Tab focus, closes via Escape, and returns focus to the trigger.
  const imageTrigger = view.locator(".image-frame");
  await imageTrigger.click();
  await expect(view.locator(".image-lightbox")).toBeVisible();
  const closeButton = view.getByRole("button", { name: "Close image" });
  await expect(closeButton).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(closeButton).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(closeButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(view.locator(".image-lightbox")).toHaveCount(0);
  await expect(imageTrigger).toBeFocused();

  await submittedAnswers(page, view);
  const submitted = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { message_id: string };
  await postToBundle(page, {
    protocol: "wispace-micro",
    version: 1,
    type: "attempt.submit.result",
    message_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    correlation_id: submitted.message_id,
    revision: 1,
    payload: { attempt_id: "a1", status: "verified", aggregate: 8.5 },
  });
  await expect(view.getByRole("status")).toHaveCount(1);
  await expect(view.locator("#notice")).toBeHidden();
  await expect(view.locator("#notice")).toHaveText("");
  await expect(view.getByRole("status")).toContainText("85%");
  await expect(view.getByRole("status")).toContainText(
    "Your writing scored 8.5/10"
  );
  await expect(view.locator(".score-ring-value")).toHaveText("85%");
  await expect(view.locator(".score-banner-text")).toHaveText(
    "Your writing scored 8.5/10"
  );
  await expect(view.locator(".trophy-icon")).toHaveCount(1);
  await expect(view.locator("#app")).not.toContainText("SECRET_EXPLANATION");
  await expect(view.locator("#app")).not.toContainText("SECRET_SAMPLE");
  await expect(view.locator("#app")).not.toContainText("SECRET_RUBRIC");
  expect(cspViolations).toEqual([]);
});

test("resize after an init carries the init revision", async ({ page }) => {
  const view = await openBundle(page);
  const resizes = async () =>
    (await received(page)).filter((item) => item.data.type === "resize");
  const before = (await resizes()).length;
  await postToBundle(page, {
    ...initMessage,
    message_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    revision: 3,
  });
  await expect(view.locator("#app")).toContainText("Choose.");
  await expect
    .poll(async () => (await resizes()).length)
    .toBeGreaterThan(before);
  expect((await resizes())[before]!.data["revision"]).toBe(3);
});

test("locks answers and blocks duplicate submits while pending, then unlocks on error", async ({
  page,
}) => {
  const view = await openBundle(page);
  await postToBundle(page, hintsMessage);
  const box = view.getByRole("textbox", { name: "Answer for question 1" });
  const grade = view.getByRole("button", { name: "Grade answer" }).first();
  const submit = view.getByRole("button", { name: "Submit attempt" });

  await box.fill("First submitted draft.");
  await submit.click();
  await expect
    .poll(
      async () =>
        (await received(page)).filter(
          (item) => item.data.type === "attempt.submit.request"
        ).length
    )
    .toBe(1);

  await expect(box).toHaveAttribute("readonly", "");
  await expect(grade).toBeDisabled();
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await submit.click({ force: true });
  expect(
    (await received(page)).filter(
      (item) => item.data.type === "attempt.submit.request"
    )
  ).toHaveLength(1);

  const first = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { message_id: string; payload: { idempotency_key: string } };
  await postToBundle(page, {
    protocol: "wispace-micro",
    version: 1,
    type: "error",
    message_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    correlation_id: first.message_id,
    revision: 1,
    payload: { code: "TEMPORARY", retryable: true, retry_after_ms: null },
  });

  await expect(box).not.toHaveAttribute("readonly", "");
  await expect(grade).toBeEnabled();
  await expect(submit).toBeEnabled();
  await expect(submit).not.toHaveAttribute("aria-busy", "true");

  await box.fill("Corrected second draft.");
  await submit.click();
  await expect
    .poll(
      async () =>
        (await received(page)).filter(
          (item) => item.data.type === "attempt.submit.request"
        ).length
    )
    .toBe(2);
  const requests = (await received(page)).filter(
    (item) => item.data.type === "attempt.submit.request"
  );
  const second = requests[1]!.data as {
    message_id: string;
    payload: { answers: Record<string, unknown>; idempotency_key: string };
  };
  expect(second.payload.answers).toEqual({ "1": "Corrected second draft." });
  expect(second.payload.idempotency_key).not.toBe(
    first.payload.idempotency_key
  );

  await postToBundle(page, {
    protocol: "wispace-micro",
    version: 1,
    type: "attempt.submit.result",
    message_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    correlation_id: second.message_id,
    revision: 1,
    payload: { status: "unverified" },
  });
  await expect(box).toHaveValue("Corrected second draft.");
  await expect(box).toHaveAttribute("readonly", "");
  await expect(view.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("reorder grid and writing submit bar switch at Tailwind md (768px)", async ({
  page,
}) => {
  const view = await openBundle(page);
  const setFrameWidth = (width: number) =>
    page.evaluate((w) => {
      const frame = document.getElementById("frame") as HTMLIFrameElement;
      frame.style.width = `${w}px`;
    }, width);

  await postToBundle(page, {
    ...initMessage,
    message_id: "f1111111-1111-4111-8111-111111111111",
    revision: 1,
    payload: {
      data: {
        meta: { type: "reorder", instruction: "Order." },
        exercise: [
          {
            questions_no: 1,
            question_text: "Order items.",
            options: ["First", "Second", "Third"],
          },
        ],
      },
    },
  });
  const gridColumns = () =>
    view
      .locator(".reorder-grid")
      .evaluate(
        (el) =>
          getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length
      );
  await setFrameWidth(700);
  await expect.poll(gridColumns).toBe(1);
  await setFrameWidth(768);
  await expect.poll(gridColumns).toBe(2);

  await postToBundle(page, { ...hintsMessage, revision: 2 });
  const barDirection = () =>
    view
      .locator(".submit-bar")
      .evaluate((el) => getComputedStyle(el).flexDirection);
  await setFrameWidth(700);
  await expect.poll(barDirection).toBe("column");
  await setFrameWidth(768);
  await expect.poll(barDirection).toBe("row");
});

test("custom select exposes aria-selected and aria-activedescendant during keyboard navigation", async ({
  page,
}) => {
  const view = await openBundle(page);
  await postToBundle(page, {
    ...initMessage,
    message_id: "f2222222-2222-4222-8222-222222222222",
    revision: 1,
    payload: {
      data: {
        meta: { type: "choose_from_list", instruction: "Choose." },
        exercise: [
          {
            questions_no: 1,
            question_text: "Sales ___ quickly.",
            options: ["rose", "fell", "stalled"],
          },
        ],
      },
    },
  });
  const trigger = view.getByRole("combobox", {
    name: "Answer for question 1",
  });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(trigger).toHaveAttribute("aria-controls", "select-menu-1");
  await expect(trigger).toHaveAttribute(
    "aria-activedescendant",
    "select-option-1-0"
  );
  await page.keyboard.press("ArrowDown");
  await expect(trigger).toHaveAttribute(
    "aria-activedescendant",
    "select-option-1-1"
  );
  // Escape closes without exposing the highlighted option as a choice.
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).not.toHaveAttribute("aria-activedescendant", /.+/);
  await expect(trigger).toHaveAccessibleName("Answer for question 1");

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).not.toHaveAttribute("aria-activedescendant", /.+/);
  await expect(trigger).toHaveAccessibleName("Answer for question 1: fell");
  await expect(trigger).toContainText("fell");

  // Navigating again and pressing Escape preserves the committed choice.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(trigger).toHaveAttribute(
    "aria-activedescendant",
    "select-option-1-2"
  );
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAccessibleName("Answer for question 1: fell");

  await trigger.click();
  await expect(view.getByRole("option", { name: "fell" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(view.getByRole("option", { name: "rose" })).toHaveAttribute(
    "aria-selected",
    "false"
  );
  await expect(view.getByRole("option", { name: "stalled" })).toHaveAttribute(
    "aria-selected",
    "false"
  );
  await page.keyboard.press("Escape");

  // Submitted read-only combobox keeps its committed accessible name; Retry resets it.
  await submittedAnswers(page, view);
  const submitted = (await received(page)).find(
    (item) => item.data.type === "attempt.submit.request"
  )!.data as { message_id: string };
  await postToBundle(page, {
    protocol: "wispace-micro",
    version: 1,
    type: "attempt.submit.result",
    message_id: "f3333333-3333-4333-8333-333333333333",
    correlation_id: submitted.message_id,
    revision: 1,
    payload: {
      attempt_id: "a-list-1",
      status: "verified",
      correct_count: 1,
      total: 1,
    },
  });
  await expect(trigger).toBeDisabled();
  await expect(trigger).toHaveAccessibleName("Answer for question 1: fell");

  await view.getByRole("button", { name: "Retry" }).click();
  const resetTrigger = view.getByRole("combobox", {
    name: "Answer for question 1",
  });
  await expect(resetTrigger).toBeEnabled();
  await expect(resetTrigger).toHaveAccessibleName("Answer for question 1");
  await expect(resetTrigger).toContainText("______");
});
