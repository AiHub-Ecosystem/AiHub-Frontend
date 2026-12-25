import { ERROR_GUIDE, type GuidedErrorCode } from "@/data/error-guide";
import type { RequestLog, RequestLogPage } from "@/lib/request-log";

const ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const STEP_MS = 10 * 60_000;
const MINUTE_MS = 60_000;

type SampleEndpoint = { method: "GET" | "POST"; path: string };
const TASK2 = {
  method: "POST",
  path: "/v2/ielts/writing/task2/grade",
} as const;
const TASK1 = {
  method: "POST",
  path: "/v2/ielts/writing/task1/grade",
} as const;
const SPEAKING = {
  method: "POST",
  path: "/v2/ielts/speaking/questions/grade",
} as const;
const EXERCISE = {
  method: "POST",
  path: "/v2/ielts/writing/micro-exercises",
} as const;
const TEMPLATES = {
  method: "GET",
  path: "/v2/ielts/writing/task1/templates",
} as const;
const READING = {
  method: "GET",
  path: "/v2/ielts/reading/tests/{id}",
} as const;
const ENDPOINTS: SampleEndpoint[] = [
  TASK2,
  TASK1,
  SPEAKING,
  EXERCISE,
  TEMPLATES,
  READING,
];

/** The first rows are chosen, so each kind of outcome shows without scrolling. */
const RECENT: [
  minutes: number,
  endpoint: SampleEndpoint,
  code: GuidedErrorCode | null,
  environment: RequestLog["environment"],
][] = [
  [2, TASK2, "AI_SERVICE_TIMEOUT", "production"],
  [5, TASK2, null, "production"],
  [8, SPEAKING, "AUDIO_UNREADABLE", "production"],
  [12, TEMPLATES, null, "sandbox"],
  [16, TASK2, "IDEMPOTENCY_CONFLICT", "sandbox"],
  [21, TASK1, null, "production"],
  [27, TASK2, "RATE_LIMITED", "production"],
  [28, TASK2, "RATE_LIMITED", "production"],
  [34, TEMPLATES, "INVALID_REQUEST", "sandbox"],
  [41, EXERCISE, "FORBIDDEN", "sandbox"],
];
const OLDER_ROWS = 74;

/** A small seeded generator, so the sample is the same on every load. */
function seeded(seed: number) {
  let state = seed;
  const next = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
  return {
    next,
    pick: <T>(items: readonly T[]): T =>
      items[Math.floor(next() * items.length)],
  };
}

/**
 * Sample request logs for the Sandbox Organization. They show an integration
 * that already runs in Production, because that is what the page is for.
 */
export function sandboxRequestLogs(now: Date): RequestLogPage {
  // Stable for ten minutes, so an ID on screen can be searched and refreshed.
  const anchor = Math.floor(now.getTime() / STEP_MS) * STEP_MS;
  const random = seeded(7);

  function requestId(time: number) {
    let stamp = "";
    for (let rest = time, digit = 0; digit < 10; digit += 1) {
      stamp = ID_ALPHABET[rest % 32] + stamp;
      rest = Math.floor(rest / 32);
    }
    const tail = Array.from({ length: 16 }, () =>
      random.pick([...ID_ALPHABET])
    );
    return `req_${stamp}${tail.join("")}`;
  }

  function row(
    minutes: number,
    endpoint: SampleEndpoint,
    code: GuidedErrorCode | null,
    environment: RequestLog["environment"]
  ): RequestLog {
    const time = anchor - Math.round(minutes * MINUTE_MS);
    const status = code ? ERROR_GUIDE[code].status : 200;
    const refused = status >= 400 && status < 500;
    const usesAi = endpoint.method === "POST" && !refused;
    const aiMs = !usesAi
      ? null
      : code === "AI_SERVICE_TIMEOUT"
        ? 60_000
        : 4_000 + Math.floor(random.next() * 14_000);
    const overhead = refused
      ? 12 + Math.floor(random.next() * 50)
      : 60 + Math.floor(random.next() * 180);
    return {
      request_id: requestId(time),
      created_at: new Date(time).toISOString(),
      ...endpoint,
      status,
      error_code: code,
      environment,
      api_key_name:
        environment === "sandbox"
          ? "Dev Sandbox"
          : random.pick(["Web Production", "Mobile Production"]),
      total_ms: (aiMs ?? 0) + overhead,
      ai_ms: aiMs,
      billable:
        environment === "production" && endpoint.method === "POST" && !code,
    };
  }

  const logs = RECENT.map((entry) => row(...entry));
  let minutes = 55;
  for (let index = 0; index < OLDER_ROWS; index += 1) {
    minutes += 8 + random.next() * 150;
    const endpoint = random.pick(ENDPOINTS);
    const code: GuidedErrorCode | null =
      random.next() >= 0.16
        ? null
        : endpoint.method === "GET"
          ? random.pick(["INVALID_REQUEST", "RATE_LIMITED"] as const)
          : random.pick([
              "INVALID_REQUEST",
              "RATE_LIMITED",
              "AI_SERVICE_ERROR",
              "PAYLOAD_TOO_LARGE",
              endpoint === SPEAKING
                ? "AUDIO_UNREADABLE"
                : "IDEMPOTENCY_CONFLICT",
            ] as const);
    logs.push(
      row(
        minutes,
        endpoint,
        code,
        random.next() < 0.75 ? "production" : "sandbox"
      )
    );
  }
  return { generated_at: now.toISOString(), logs };
}
