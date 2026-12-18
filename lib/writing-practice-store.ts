import { randomBytes, randomUUID } from "node:crypto";

/**
 * The BFF side of one Writing practice visit (ADR-0254 decision 32): the
 * caller session UUID, the stored exercise, and every idempotent operation
 * reserved before it was dispatched.
 *
 * The browser carries only an opaque HttpOnly token, so it never sees or
 * chooses the session UUID sent to AIHUB.
 *
 * shortcut: the map lives in one server process's memory, so a restart loses
 * sessions; move it to Postgres when the demo runs more than one instance.
 */

export const WRITING_PRACTICE_COOKIE = "__Secure-aihub_writing_practice";

export type PendingKind = "create" | "grade" | "attempt";

export interface PendingOperation {
  readonly kind: PendingKind;
  /** The logical action; its Idempotency-Key is reused for every retry. */
  readonly slot: string;
  /** The Idempotency-Key sent to AIHUB. */
  readonly key: string;
  readonly exerciseId: string;
  readonly body: Record<string, unknown>;
  /** The stored response; a replay returns it without another dispatch. */
  result: Record<string, unknown> | null;
}

export interface PracticeSession {
  readonly sessionId: string;
  exerciseId: string | null;
  readonly pending: Map<string, PendingOperation>;
}

const sessions = new Map<string, PracticeSession>();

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

export function openPracticeSession(request: Request) {
  const existing = tokenFromRequest(request);
  if (existing !== null) {
    const session = sessions.get(existing);
    if (session) return { token: existing, session, isNew: false };
  }
  const token = randomBytes(32).toString("base64url");
  const session: PracticeSession = {
    sessionId: randomUUID(),
    exerciseId: null,
    pending: new Map(),
  };
  sessions.set(token, session);
  return { token, session, isNew: true };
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

export function dropPending(session: PracticeSession, slot: string) {
  session.pending.delete(slot);
}

export function listPending(session: PracticeSession) {
  return [...session.pending.values()];
}

export function resetPracticeSessions() {
  sessions.clear();
}
