import {
  createMessageId,
  parseEnvelope,
  PROTOCOL,
  PROTOCOL_VERSION,
  type Envelope,
} from "@/embed/writing-micro/src/protocol";

/**
 * The host side of wispace-micro v1 (ADR-0254 decision 31): a message is
 * accepted only from the iframe's exact origin and window, and every reply
 * goes to that explicit origin.
 */

export interface FrameSource {
  readonly origin: string;
  readonly contentWindow: Pick<Window, "postMessage"> | null;
}

export function frameForEvent(
  event: Pick<MessageEvent, "origin" | "source">,
  frames: readonly FrameSource[]
): FrameSource | null {
  if (event.source === null) return null;
  return (
    frames.find(
      (frame) =>
        frame.origin === event.origin &&
        frame.contentWindow !== null &&
        frame.contentWindow === event.source
    ) ?? null
  );
}

export type ParsedFrameMessage = ReturnType<typeof parseEnvelope>;

export function parseFrameMessage(data: unknown): ParsedFrameMessage {
  return parseEnvelope(data);
}

export function reply(
  frame: FrameSource,
  type: string,
  payload: Record<string, unknown>,
  revision: number,
  correlationId?: string
) {
  if (!frame.contentWindow) return;
  const envelope: Envelope = {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type,
    message_id: createMessageId(),
    ...(correlationId === undefined ? {} : { correlation_id: correlationId }),
    revision,
    payload,
  };
  frame.contentWindow.postMessage(envelope, frame.origin);
}

export interface PracticeError {
  readonly code: string;
  readonly message?: string;
  readonly retryable?: boolean;
  readonly retry_after_ms?: number;
}

/** An EduAI error as the `error` message the iframe shows. */
export function errorPayload(error: PracticeError) {
  return {
    code: error.code,
    ...(error.message === undefined ? {} : { message: error.message }),
    retryable: error.retryable === true,
    retry_after_ms: error.retry_after_ms ?? null,
  };
}

/**
 * Whether the host may retry automatically: only when EduAI marked it
 * retryable, and never for the permanent practice conflicts (ADR-0254).
 */
export function canRetryAutomatically(error: PracticeError): boolean {
  const code: string = error.code;
  return (
    error.retryable === true &&
    code !== "WRITING_SESSION_CONFLICT" &&
    code !== "IDEMPOTENCY_CONFLICT"
  );
}
