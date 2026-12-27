export const PROTOCOL = "wispace-micro";
export const PROTOCOL_VERSION = 1;

/** ADR-0254 decision 31: both windows cap payloads at 256 KiB. */
export const MAX_MESSAGE_BYTES = 256 * 1024;

export type OutboundType =
  | "ready"
  | "grade.request"
  | "attempt.submit.request"
  | "resize"
  // Sent in session mode only (ADR-0283 decision 17).
  | "attempt.completed"
  | "error";

export type InboundType =
  "init" | "grade.result" | "attempt.submit.result" | "error";

const INBOUND_TYPES: ReadonlySet<string> = new Set<InboundType>([
  "init",
  "grade.result",
  "attempt.submit.result",
  "error",
]);

export interface Envelope {
  protocol: string;
  version: number;
  type: string;
  message_id: string;
  correlation_id?: string;
  revision: number;
  payload: Record<string, unknown>;
}

export type ParseResult =
  | { kind: "ok"; message: Envelope }
  | { kind: "unsupported_version"; messageId: string; revision: number }
  | { kind: "drop" };

export function isPlainObject(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isInboundType(type: string): type is InboundType {
  return INBOUND_TYPES.has(type);
}

/** Fresh UUID per message; also used fresh per grade/submit idempotency key. */
export function createMessageId(): string {
  const cryptoObject = globalThis.crypto;
  if (cryptoObject?.randomUUID) {
    return cryptoObject.randomUUID();
  }
  const bytes = new Uint8Array(16);
  cryptoObject.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** UTF-8 size of a JSON-serialised value; decision 31 caps it at 256 KiB. */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function parseEnvelope(data: unknown): ParseResult {
  if (!isPlainObject(data)) {
    return { kind: "drop" };
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(data);
  } catch {
    return { kind: "drop" };
  }
  if (
    typeof serialized !== "string" ||
    byteLength(serialized) > MAX_MESSAGE_BYTES
  ) {
    return { kind: "drop" };
  }
  if (data["protocol"] !== PROTOCOL) {
    return { kind: "drop" };
  }
  const messageId = data["message_id"];
  if (typeof data["type"] !== "string" || data["type"] === "") {
    return { kind: "drop" };
  }
  if (typeof messageId !== "string" || messageId === "") {
    return { kind: "drop" };
  }
  const revision = data["revision"];
  const revisionValid =
    typeof revision === "number" && Number.isInteger(revision) && revision >= 0;
  if (data["version"] !== PROTOCOL_VERSION) {
    return {
      kind: "unsupported_version",
      messageId,
      revision: revisionValid ? revision : 0,
    };
  }
  if (!revisionValid || !isPlainObject(data["payload"])) {
    return { kind: "drop" };
  }
  const correlationId = data["correlation_id"];
  if (correlationId !== undefined && typeof correlationId !== "string") {
    return { kind: "drop" };
  }
  const message: Envelope = {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type: data["type"],
    message_id: messageId,
    revision,
    payload: data["payload"],
  };
  if (typeof correlationId === "string") {
    message.correlation_id = correlationId;
  }
  return { kind: "ok", message };
}

export function makeEnvelope(
  type: OutboundType,
  payload: Record<string, unknown>,
  revision: number,
  correlationId?: string
): Envelope {
  const envelope: Envelope = {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type,
    message_id: createMessageId(),
    revision,
    payload,
  };
  if (correlationId !== undefined) {
    envelope.correlation_id = correlationId;
  }
  return envelope;
}
