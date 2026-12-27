import { describe, expect, it } from "vitest";

import {
  EXPIRED_TEXT,
  EXPIRY_WARNING_TEXT,
  RETRYABLE_LOAD_TEXT,
  UNSUPPORTED_TYPE_TEXT,
  createSessionMode,
} from "../../embed/writing-micro/src/session-mode.js";
import type { SessionApi } from "../../embed/writing-micro/src/session-api.js";
import type { SessionError } from "../../embed/writing-micro/src/embed-session.js";
import type { AttemptSummary } from "../../embed/writing-micro/src/types.js";
import type { Envelope } from "../../embed/writing-micro/src/protocol.js";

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

const okLoad: LoadResult = { ok: true, view: view(), serverTime: null };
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

/** A fake clock the tests move by hand. */
function fakeClock(start: number) {
  const timers: Array<{ at: number; callback: () => void; done?: boolean }> = [];
  let current = start;
  return {
    now: () => current,
    schedule: (delay: number, callback: () => void) => {
      timers.push({ at: current + delay, callback });
      return timers.length;
    },
    /**
     * Moves the clock to `to`, running every timer due by then. Timers are
     * re-scanned after each run, so one scheduled from another still fires.
     */
    advance(to: number): void {
      current = to;
      let running = true;
      while (running) {
        running = false;
        const due = timers
          .filter((item) => item.at <= to && !item.done)
          .sort((left, right) => left.at - right.at);
        for (const timer of due) {
          timer.done = true;
          running = true;
          timer.callback();
        }
      }
    },
  };
}

interface Setup {
  readonly mode: ReturnType<typeof createSessionMode>;
  readonly notices: string[];
  readonly sent: Envelope[];
  readonly keys: string[];
  readonly clock: ReturnType<typeof fakeClock>;
}

function setup(
  loads: LoadResult[],
  submits: SubmitResult[],
  options: {
    onLoadFailed?: (text: string, canRetry: boolean) => void;
    clock?: ReturnType<typeof fakeClock>;
  } = {}
): Setup {
  const notices: string[] = [];
  const sent: Envelope[] = [];
  const keys: string[] = [];
  const clock = options.clock ?? fakeClock(Date.parse("2026-12-26T00:00:00.000Z"));
  let loadIndex = 0;
  const api: SessionApi = {
    load: async () => {
      return loads[Math.min(loadIndex++, loads.length - 1)]!;
    },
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
    send: (type, payload) => {
      sent.push({
        protocol: "wispace-micro",
        version: 1,
        type,
        message_id: "id",
        revision: 0,
        payload,
      });
      return "message-id";
    },
    now: clock.now,
    schedule: clock.schedule,
    onLoadFailed: options.onLoadFailed ?? (() => {}),
  });
  return { mode, notices, sent, keys, clock };
}

/** Opens the exercise, then lets the load promise settle. */
async function open(setupResult: Setup): Promise<void> {
  setupResult.mode.load();
  await flush();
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
        load: async () => ({ ok: true, view: { ...view(), attempts }, serverTime: null }),
        submit: async () => verified,
      },
      view: {
        render: (snapshot) => rendered.push(snapshot.meta.type),
        notice: (text) => notices.push(text),
        feedback: () => {},
        history: (value) => histories.push(value),
      },
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
    }).load();
    expect(notices).toContain("Loading your exercise…");
    await flush();
    expect(rendered).toEqual(["gap_filling"]);
    expect(histories).toEqual([attempts]);
  });

  it("offers a retry after a retryable load failure", async () => {
    const failures: Array<[string, boolean]> = [];
    const rendered: unknown[] = [];
    let first = true;
    const mode = createSessionMode({
      api: {
        load: async () => {
          if (first) {
            first = false;
            return { ok: false, failure: { kind: "network" } } satisfies LoadResult;
          }
          return okLoad;
        },
        submit: async () => verified,
      },
      view: {
        render: (snapshot) => rendered.push(snapshot.meta.type),
        notice: () => {},
        feedback: () => {},
        history: () => {},
      },
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: (text, canRetry) => failures.push([text, canRetry]),
    });
    mode.load();
    await flush();
    expect(failures).toEqual([[RETRYABLE_LOAD_TEXT, true]]);
    mode.load();
    await flush();
    expect(rendered).toEqual(["gap_filling"]);
  });

  it("keeps the backend wait time when a load answers 429", async () => {
    const failures: Array<[string, boolean]> = [];
    createSessionMode({
      api: {
        load: async () => ({
          ok: false,
          failure: {
            kind: "http",
            status: 429,
            payload: {
              code: "RATE_LIMITED",
              message: "slow",
              request_id: "r",
              retryable: true,
              retry_after_ms: 3_600_000,
            },
          },
        }),
        submit: async () => verified,
      },
      view: { render: () => {}, notice: () => {}, feedback: () => {}, history: () => {} },
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: (text, canRetry) => failures.push([text, canRetry]),
    }).load();
    await flush();
    expect(failures).toHaveLength(1);
    expect(failures[0]![0]).toContain("60 minutes");
    expect(failures[0]![1]).toBe(true);
  });

  it("says an unsupported type cannot be opened here and offers no retry", async () => {
    const failures: Array<[string, boolean]> = [];
    createSessionMode({
      api: {
        load: async () => ({ ok: false, unsupportedType: true }),
        submit: async () => verified,
      },
      view: { render: () => {}, notice: () => {}, feedback: () => {}, history: () => {} },
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: (text, canRetry) => failures.push([text, canRetry]),
    }).load();
    await flush();
    expect(failures).toEqual([[UNSUPPORTED_TYPE_TEXT, false]]);
  });

  it("ignores a second load while one is in flight", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let loads = 0;
    const rendered: unknown[] = [];
    const mode = createSessionMode({
      api: {
        load: async () => {
          loads += 1;
          await gate;
          return okLoad;
        },
        submit: async () => verified,
      },
      view: {
        render: (snapshot) => rendered.push(snapshot.meta.type),
        notice: () => {},
        feedback: () => {},
        history: () => {},
      },
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
    });
    mode.load();
    mode.load();
    await flush();
    release!();
    await flush();
    expect(loads).toBe(1);
    expect(rendered).toEqual(["gap_filling"]);
  });
});

describe("expiry", () => {
  const expiresAt = new Date("2026-12-26T01:00:00.000Z");
  const start = Date.parse("2026-12-26T00:00:00.000Z");

  it("warns once, five minutes before the expiry, on a correct clock", async () => {
    const clock = fakeClock(start);
    const setupResult = setup(
      [{ ok: true, view: view(expiresAt), serverTime: null }],
      [],
      { clock }
    );
    await open(setupResult);
    // Loading twice must not warn twice.
    setupResult.mode.load();
    await flush();
    // The warning is due 55 minutes after the load, on a correct clock.
    setupResult.clock.advance(start + 54 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(0);
    setupResult.clock.advance(start + 56 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(1);
  });

  it("warns on the server clock when the client is ten minutes slow", async () => {
    const clock = fakeClock(start);
    // The client believes it is 00:00; the server says it is 00:10.
    const setupResult = setup([{ ok: true, view: view(expiresAt), serverTime: start + 10 * 60 * 1000 }], [], {
      clock,
    });
    await open(setupResult);
    // Corrected for the offset, the warning comes 45 minutes from now rather
    // than 55, so the uncorrected clock would still be waiting.
    setupResult.clock.advance(start + 46 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(1);
  });

  it("does not warn early when the client is ten minutes fast", async () => {
    const clock = fakeClock(start);
    // The client believes it is 00:00; the server says it was 00:10 ten
    // minutes ago, so the correction pushes the warning out.
    const setupResult = setup([{ ok: true, view: view(expiresAt), serverTime: start - 10 * 60 * 1000 }], [], {
      clock,
    });
    await open(setupResult);
    setupResult.clock.advance(start + 54 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(0);
    setupResult.clock.advance(start + 66 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(1);
  });

  it("falls back to the client clock when the Date header is missing or wrong", async () => {
    for (const load of [
      { ok: true as const, view: view(expiresAt), serverTime: null },
      // A Date header that cannot be parsed is the same as no header.
      { ok: true as const, view: view(expiresAt), serverTime: Number.NaN },
    ]) {
      const clock = fakeClock(start);
      const setupResult = setup([load], [], { clock });
      await open(setupResult);
      setupResult.clock.advance(start + 55 * 60 * 1000 + 1000);
      expect(
        setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
      ).toHaveLength(1);
    }
  });

  it("stops submits and asks the learner to reopen at expiry", async () => {
    const clock = fakeClock(start);
    const setupResult = setup([{ ok: true, view: view(expiresAt), serverTime: null }], [verified], {
      clock,
    });
    await open(setupResult);
    setupResult.clock.advance(start + 61 * 60 * 1000);
    expect(setupResult.notices).toContain(EXPIRED_TEXT);
    answered(setupResult.mode);
    setupResult.mode.session.submit();
    await flush();
    expect(setupResult.keys).toHaveLength(0);
  });

  it("warns at once when opened with less than five minutes left", async () => {
    const clock = fakeClock(start);
    const soon = new Date(start + 3 * 60 * 1000);
    const setupResult = setup(
      [{ ok: true, view: view(soon), serverTime: null }],
      [],
      { clock }
    );
    await open(setupResult);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(1);
    expect(setupResult.notices).not.toContain(EXPIRED_TEXT);
    // Still at most once, and stops at expiry.
    setupResult.clock.advance(start + 2 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(1);
    setupResult.clock.advance(start + 4 * 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(1);
    expect(setupResult.notices).toContain(EXPIRED_TEXT);
  });

  it("does not warn when opened after expiry", async () => {
    const clock = fakeClock(start);
    const past = new Date(start - 1000);
    const setupResult = setup(
      [{ ok: true, view: view(past), serverTime: null }],
      [verified],
      { clock }
    );
    await open(setupResult);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(0);
    expect(setupResult.notices).toContain(EXPIRED_TEXT);
    setupResult.clock.advance(start + 60 * 1000);
    expect(
      setupResult.notices.filter((text) => text === EXPIRY_WARNING_TEXT)
    ).toHaveLength(0);
    answered(setupResult.mode);
    setupResult.mode.session.submit();
    await flush();
    expect(setupResult.keys).toHaveLength(0);
  });

  it("shows the total and records history when an in-flight submit succeeds after expiry", async () => {
    let release: ((value: SubmitResult) => void) | undefined;
    const notices: string[] = [];
    const histories: Array<readonly AttemptSummary[] | null> = [];
    const sent: Envelope[] = [];
    const keys: string[] = [];
    const clock = fakeClock(start);
    const mode = createSessionMode({
      api: {
        load: async () => ({ ok: true, view: view(expiresAt), serverTime: null }),
        submit: (_answers, key) => {
          keys.push(key);
          return new Promise<SubmitResult>((resolve) => {
            release = resolve;
          });
        },
      },
      view: {
        render: () => {},
        notice: (text) => notices.push(text),
        feedback: () => {},
        history: (value) => histories.push(value),
      },
      send: (type, payload) => {
        sent.push({
          protocol: "wispace-micro",
          version: 1,
          type,
          message_id: "id",
          revision: 0,
          payload,
        });
        return "message-id";
      },
      now: clock.now,
      schedule: clock.schedule,
      onLoadFailed: () => {},
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    clock.advance(start + 61 * 60 * 1000);
    expect(notices).toContain(EXPIRED_TEXT);

    release!(verified);
    await flush();
    expect(notices.at(-1)).toBe("2/3 correct");
    expect(histories.at(-1)).toEqual([
      {
        attempt_id: "a1",
        status: "verified",
        aggregate: null,
        server_receipt_time: "2026-12-26T00:00:01Z",
        score: { correct_count: 2, total: 3 },
      },
    ]);
    expect(sent.filter((item) => item.type === "attempt.completed")).toHaveLength(1);
    mode.session.submit();
    await flush();
    expect(keys).toHaveLength(1);
  });

  it("shows EXPIRED_TEXT when an in-flight submit fails after expiry", async () => {
    let release: ((value: SubmitResult) => void) | undefined;
    const notices: string[] = [];
    const keys: string[] = [];
    const clock = fakeClock(start);
    const mode = createSessionMode({
      api: {
        load: async () => ({ ok: true, view: view(expiresAt), serverTime: null }),
        submit: (_answers, key) => {
          keys.push(key);
          return new Promise<SubmitResult>((resolve) => {
            release = resolve;
          });
        },
      },
      view: {
        render: () => {},
        notice: (text) => notices.push(text),
        feedback: () => {},
        history: () => {},
      },
      send: () => "message-id",
      now: clock.now,
      schedule: clock.schedule,
      onLoadFailed: () => {},
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    clock.advance(start + 61 * 60 * 1000);
    expect(notices).toContain(EXPIRED_TEXT);

    release!(network);
    await flush();
    expect(notices.at(-1)).toBe(EXPIRED_TEXT);
    expect(notices.join(" ")).not.toMatch(/try again/i);
    mode.session.submit();
    await flush();
    expect(keys).toHaveLength(1);
  });
});

describe("submitting", () => {
  it("shows the total only and sends attempt.completed with two ids", async () => {
    const { mode, notices, sent } = setup([okLoad], [verified]);
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    expect(notices).toContain("2/3 correct");
    expect(notices.join(" ")).not.toMatch(/question [12]/i);
    const completed = sent.filter((item) => item.type === "attempt.completed");
    expect(completed).toHaveLength(1);
    expect(Object.keys(completed[0]!.payload)).toEqual(["exercise_id", "attempt_id"]);
    expect(completed[0]!.payload).toMatchObject({
      exercise_id: exerciseId,
      attempt_id: "a1",
    });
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
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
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
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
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
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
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
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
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
            payload: {
              code: "RATE_LIMITED",
              message: "slow",
              request_id: "r",
              retryable: true,
              retry_after_ms: 86_400_000,
            },
            retryAfterSeconds: 86_400,
          } satisfies SessionError,
        }),
      },
      view: { render: () => {}, notice: (text) => notices.push(text), feedback: () => {}, history: () => {} },
      send: () => "message-id",
      now: () => 0,
      schedule: () => 0,
      onLoadFailed: () => {},
    });
    mode.load();
    await flush();
    answered(mode);
    mode.session.submit();
    await flush();
    const text = notices.join(" ");
    expect(text).toContain("24 hours");
    expect(text).not.toMatch(/RATE_LIMITED|429|attempt limit/i);
  });
});
