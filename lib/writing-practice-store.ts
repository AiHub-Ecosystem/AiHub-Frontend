import { createHash, randomBytes, randomUUID } from "node:crypto";

/**
 * The BFF side of one Writing practice visit (ADR-0254 decision 32): the
 * caller session UUID, the stored exercise, and every idempotent operation
 * reserved before it was dispatched.
 *
 * The browser carries only an opaque HttpOnly token, so it never sees or
 * chooses the session UUID sent to EduAI.
 *
 * shortcut: the map lives in one server process's memory, so a restart loses
 * sessions; move it to Postgres when the demo runs more than one instance.
 */

export const WRITING_PRACTICE_COOKIE = "__Secure-aihub_writing_practice";

export type PendingKind =
  "create" | "create_long" | "create_micro" | "grade" | "attempt";

export interface PendingOperation {
  readonly kind: PendingKind;
  /** The logical action; its Idempotency-Key is reused for every retry. */
  readonly slot: string;
  /** The Idempotency-Key sent to EduAI. */
  readonly key: string;
  readonly exerciseId: string;
  readonly body: Record<string, unknown>;
  /** The stored response; a replay returns it without another dispatch. */
  result: Record<string, unknown> | null;
}

export interface PracticeSession {
  readonly sessionId: string;
  /** The Declared User ID that created it; another identity never resumes it. */
  readonly identity: string;
  /** The selected environment and a hash of the API key that created it. */
  readonly environment: string;
  readonly keyScope: string;
  exerciseId: string | null;
  /** The type and proxied question images of that exercise. */
  exerciseType: string | null;
  images: ReadonlyMap<number, string>;
  readonly pending: Map<string, PendingOperation>;
  lastUsedAt: number;
}

const sessions = new Map<string, PracticeSession>();
const IDLE_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 1_000;

/** Drops idle sessions and, past the cap, the least recently used ones. */
export function prune(now: number) {
  for (const [token, session] of sessions) {
    if (now - session.lastUsedAt > IDLE_TTL_MS) sessions.delete(token);
  }
  if (sessions.size <= MAX_SESSIONS) return;
  const oldest = [...sessions.entries()]
    .sort(([, a], [, b]) => a.lastUsedAt - b.lastUsedAt)
    .slice(0, sessions.size - MAX_SESSIONS);
  for (const [token] of oldest) sessions.delete(token);
}

function tokenFromRequest(request: Request) {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${WRITING_PRACTICE_COOKIE}=`)) continue;
    const value = trimmed.slice(WRITING_PRACTICE_COOKIE.length + 1);
    if (/^[A-Za-z0-9_-]{43}$/.test(value)) return value;
  }
  return null;
}

export function practiceCookie(token: string) {
  // Session cookie: it ends with the browser session, like the demo visit.
  return `${WRITING_PRACTICE_COOKIE}=${token}; Path=/app; HttpOnly; Secure; SameSite=Strict`;
}

/** The API key is hashed, never stored: a session is only ever bound to it. */
function keyScope(request: Request) {
  return createHash("sha256")
    .update(request.headers.get("x-demo-api-key") ?? "")
    .digest("hex");
}

/**
 * Resumes the browser's session only when the request carries the same
 * Declared User ID, environment and API key that created it; anything else
 * gets a fresh session, so one cookie can never read another learner's
 * stored results or replay its operations under different credentials.
 */
export function openPracticeSession(request: Request, identity: string) {
  const now = Date.now();
  prune(now);
  const environment = request.headers.get("x-demo-environment")?.trim() ?? "";
  const scope = keyScope(request);
  const existing = tokenFromRequest(request);
  if (existing !== null) {
    const session = sessions.get(existing);
    if (
      session &&
      session.identity === identity &&
      session.environment === environment &&
      session.keyScope === scope
    ) {
      session.lastUsedAt = now;
      return { token: existing, session, isNew: false };
    }
  }
  const token = randomBytes(32).toString("base64url");
  const session: PracticeSession = {
    sessionId: randomUUID(),
    identity,
    environment,
    keyScope: scope,
    exerciseId: null,
    exerciseType: null,
    images: new Map(),
    pending: new Map(),
    lastUsedAt: now,
  };
  sessions.set(token, session);
  return { token, session, isNew: true };
}

/**
 * The session an existing cookie names, for a request that cannot carry the
 * identity headers. It never creates one and is only for reading display data.
 */
export function resumePracticeSessionByCookie(request: Request) {
  prune(Date.now());
  const token = tokenFromRequest(request);
  return token === null ? null : (sessions.get(token) ?? null);
}

/** The reserved operation for a slot, inserted with `key` when absent. */
export function reservePending(
  session: PracticeSession,
  input: {
    kind: PendingKind;
    slot: string;
    key: string;
    exerciseId: string;
    body: Record<string, unknown>;
  }
) {
  const existing = session.pending.get(input.slot);
  if (existing) return existing;
  const operation: PendingOperation = { ...input, result: null };
  session.pending.set(input.slot, operation);
  return operation;
}

export function settlePending(
  session: PracticeSession,
  slot: string,
  result: Record<string, unknown>
) {
  const operation = session.pending.get(slot);
  if (operation) operation.result = result;
}

/** Drops a finished operation, so the same action can be taken anew. */
export function forgetPending(session: PracticeSession, slot: string) {
  session.pending.delete(slot);
}

export function listPending(session: PracticeSession) {
  return [...session.pending.values()];
}

export function resetPracticeSessions() {
  sessions.clear();
}
