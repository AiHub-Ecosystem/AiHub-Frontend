import { describe, expect, it } from "vitest";

import {
  RETRYABLE_LOAD_TEXT,
  UNSUPPORTED_TYPE_TEXT,
  createSessionMode,
} from "../../embed/writing-micro/src/session-mode.js";
import type {
  SessionApi,
} from "../../embed/writing-micro/src/session-api.js";
import type { SessionError } from "../../embed/writing-micro/src/embed-session.js";
import type { AttemptSummary } from "../../embed/writing-micro/src/types.js";

const exerciseId = "123e4567-e89b-52d3-a456-426614174000";

type LoadResult = Awaited<ReturnType<SessionApi["load"]>>;
type SubmitResult = Awaited<ReturnType<SessionApi["submit"]>>;

function view(expiresAt: Date | null = new Date("2026-12-27T12:00:00.000Z")) {
  return {
    snapshot: {
      meta: {
        type: "gap_filling" as const,
        exercise_id: exerciseId,
        instruction: "Fill.",
      },
      exercise: [
        { questions_no: 1, question_text: "Fill." },
        { questions_no: 2, question_text: "Fill again." },
      ],
    },
    attempts: [] as AttemptSummary[],
    expiresAt,
  };
}

const okLoad: LoadResult = { ok: true, view: view() };
const network: SubmitResult = { ok: false, failure: { kind: "network" } };
const verified: SubmitResult = {
  ok: true,
  attempt: {
    attempt_id: "a1",
    exercise_id: exerciseId,
    status: "verified",
    completed_at: null,
    server_receipt_time: "2026-12-26T00:00:01Z",
    score: { correct_count: 2, total: 3 },
  },
};

interface Setup {
  readonly mode: ReturnType<typeof createSessionMode>;
  readonly notices: string[];
  readonly posted: Array<Record<string, unknown>>;
  readonly keys: string[];
  readonly loads: Array<LoadResult>;
  readonly submits: Array<SubmitResult>;
}

function setup(
  loads: LoadResult[],
  submits: SubmitResult[],
  options: { onLoadFailed?: (text: string, canRetry: boolean) => void } = {}
): Setup {
  const notices: string[] = [];
  const posted: Array<Record<string, unknown>> = [];
  const keys: string[] = [];
  let loadIndex = 0;
  const api: SessionApi = {
    load: async () => loads[Math.min(loadIndex++, loads.length - 1)]!,
    submit: async (_answers, key) => {
      keys.push(key);
      return submits[Math.min(keys.length - 1, submits.length - 1)]!;
    },
  };
  const mode = createSessionMode({
    api,
    view: {
      render: () => {},
      notice: (text) => notices.push(text),
      feedback: () => {},
      history: () => {},
    },
    post: (message) => posted.push(message),
    revision: () => 0,
    ...options,
  });
  return { mode, notices, posted, keys, loads, submits };
}

/** Lets the pending load or submit promise settle. */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function answered(mode: Setup["mode"]): void {
  mode.session.answer(1, "one");
  mode.session.answer(2, "two");
}

describe("loading", () => {
  it("shows a loading message, then the exercise and its attempt history", async () => {
    const attempts: AttemptSummary[] = [
      {
        attempt_id: "old",
        status: "verified",
        completed_at: null,
        server_receipt_time: "2026-12-25T00:00:00Z",
        score: { correct_count: 1, total: 2 },
      },
    ];
    const histories: unknown[] = [];
    const rendered: unknown[] = [];
    const notices: string[] = [];
    createSessionMode({
      api: {
        load: async () => ({ ok: true, view: { ...view(), attempts } }),
        submit: async () => verified,
      },
      view: {
        render: (snapshot) => rendered.push(snapshot.meta.type),
        notice: (text) => notices.push(text),
        feedback: () => {},
        history: (value) => histories.push(value),
      },
      post: () => {},
      revision: () => 0,
    }).load();
    expect(notices).toContain("Loading your exercise…");
    await flush();
    expect(rendered).toEqual(["gap_filling"]);
    expect(histories).toEqual([attempts]);
  });

  it("offers a retry after a retryable load failure", async () => {
    const failures: Array<[string, boolean]> = [];
    const rendered: unknown[] = [];
    const mode = createSessionMode({
      api: {
        load: async () =>
          failures.length === 0 ? network : okLoad,
        submit: async () => verified,
      },
      view: {
        render: (snapshot) => rendered.push(snapshot.meta.type),
        notice: () => {},
        feedback: () => {},
        history: () => {},
      },
      post: () => {},
      revision: () => 0,
      onLoadFailed: (text, canRetry) => failures.push([text, canRetry]),
    });
    mode.load();
    await flush();
    expect(failures).toEqual([[RETRYABLE_LOAD_TEXT, true]]);
    mode.load();
    await flush();
    expect(rendered).toEqual(["gap_filling"]);
  });

  it("says an unsupported type cannot be opened here and offers no retry", async () => {
    const failures: Array<[string, boolean]> = [];
    createSessionMode({
      api: {
        load: async () => ({ ok: false, unsupportedType: true }),
        submit: async () => verified,
      },
      view: { render: () => {}, notice: () => {}, feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
      onLoadFailed: (text, canRetry) => failures.push([text, canRetry]),
    }).load();
    await flush();
    expect(failures).toEqual([[UNSUPPORTED_TYPE_TEXT, false]]);
  });

  it("warns about to-be-warned expiry only once", async () => {
    const scheduled: number[] = [];
    const notices: string[] = [];
    createSessionMode({
      api: {
        load: async () => ({
          ok: true,
          view: { ...view(), expiresAt: new Date(Date.now() + 6 * 60 * 1000) },
        }),
        submit: async () => verified,
      },
      view: { render: () => {}, notice: (text) => notices.push(text), feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
      schedule: (delay, callback) => {
        scheduled.push(delay);
        callback();
        return 0;
      },
    }).load();
    await flush();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toBeGreaterThan(0);
    expect(scheduled[0]).toBeLessThanOrEqual(60 * 1000);
    expect(notices).toContain(
      "This exercise closes soon. Submit your attempt before the session ends."
    );
  });

  it("does not warn when the expiry cannot be parsed", async () => {
    const notices: string[] = [];
    createSessionMode({
      api: { load: async () => ({ ok: true, view: view(null) }), submit: async () => verified },
      view: { render: () => {}, notice: (text) => notices.push(text), feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
      schedule: () => {
        throw new Error("no timer expected without an expiry");
      },
    }).load();
    await flush();
    expect(notices).not.toContain(
      "This exercise closes soon. Submit your attempt before the session ends."
    );
  });
});

describe("submitting", () => {
  it("shows the total only and posts attempt.completed with two ids", async () => {
    const { mode, notices, posted } = setup([okLoad], [verified]);
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    expect(notices).toContain("2/3 correct");
    expect(notices.join(" ")).not.toMatch(/question [12]/i);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      type: "attempt.completed",
      version: 1,
      payload: { exercise_id: exerciseId, attempt_id: "a1" },
    });
    expect(Object.keys(posted[0]!.payload as Record<string, unknown>)).toEqual([
      "exercise_id",
      "attempt_id",
    ]);
  });

  it("ignores a second submit while one is open", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const keys: string[] = [];
    const mode = createSessionMode({
      api: {
        load: async () => okLoad,
        submit: async (_answers, key) => {
          keys.push(key);
          await gate;
          return verified;
        },
      },
      view: { render: () => {}, notice: () => {}, feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    mode.session.submit();
    await flush();
    release!();
    await flush();
    expect(keys).toHaveLength(1);
  });

  it("reuses the same key when the same answers follow a retryable failure", async () => {
    const keys: string[] = [];
    const outcomes: SubmitResult[] = [network, verified];
    const mode = createSessionMode({
      api: {
        load: async () => okLoad,
        submit: async (_answers, key) => {
          keys.push(key);
          return outcomes[keys.length - 1]!;
        },
      },
      view: { render: () => {}, notice: () => {}, feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    expect(keys).toHaveLength(1);
    mode.session.submit();
    await flush();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("uses a new key when the answers changed", async () => {
    const keys: string[] = [];
    const mode = createSessionMode({
      api: {
        load: async () => okLoad,
        submit: async (_answers, key) => {
          keys.push(key);
          return network;
        },
      },
      view: { render: () => {}, notice: () => {}, feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    mode.session.answer(2, "changed");
    mode.session.submit();
    await flush();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("keeps the answers and stops submitting after a 401", async () => {
    const notices: string[] = [];
    const keys: string[] = [];
    const mode = createSessionMode({
      api: {
        load: async () => okLoad,
        submit: async (_answers, key) => {
          keys.push(key);
          return {
            ok: false,
            failure: {
              kind: "http",
              status: 401,
              payload: { code: "SESSION_ENDED", message: "gone", request_id: "r", retryable: false },
            } satisfies SessionError,
          };
        },
      },
      view: { render: () => {}, notice: (text) => notices.push(text), feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    expect(mode.session.closed).toBe(true);
    expect(notices.join(" ")).toMatch(/reopen the exercise/i);
    expect(notices.join(" ")).not.toMatch(/SESSION_ENDED/);
    mode.session.submit();
    await flush();
    expect(keys).toHaveLength(1);
  });

  it("tells the learner how long to wait after a 429", async () => {
    const notices: string[] = [];
    const mode = createSessionMode({
      api: {
        load: async () => okLoad,
        submit: async () => ({
          ok: false,
          failure: {
            kind: "http",
            status: 429,
            payload: { code: "ATTEMPT_LIMIT", message: "slow", request_id: "r", retryable: true, retry_after_ms: 86_400_000 },
            retryAfterSeconds: 86_400,
          } satisfies SessionError,
        }),
      },
      view: { render: () => {}, notice: (text) => notices.push(text), feedback: () => {}, history: () => {} },
      post: () => {},
      revision: () => 0,
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    const text = notices.join(" ");
    expect(text).toContain("24 hours");
    expect(text).not.toMatch(/ATTEMPT_LIMIT|429/);
  });
});
