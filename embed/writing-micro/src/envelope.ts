import {
  byteLength,
  makeEnvelope,
  MAX_MESSAGE_BYTES,
  type Envelope,
  type OutboundType,
} from "./protocol.js";

export interface SendOptions {
  correlationId?: string;
  revision?: number;
}

export type Send = (
  type: OutboundType,
  payload: Record<string, unknown>,
  options?: SendOptions
) => string | undefined;

/** Decision 31 caps both windows at 256 KiB; never send an oversize payload. */
export function buildEnvelope(
  type: OutboundType,
  payload: Record<string, unknown>,
  revision: number,
  options: SendOptions = {}
): Envelope | null {
  const envelope = makeEnvelope(
    type,
    payload,
    options.revision ?? revision,
    options.correlationId
  );
  return byteLength(JSON.stringify(envelope)) > MAX_MESSAGE_BYTES
    ? null
    : envelope;
}

export function createSender(
  post: (envelope: Envelope, targetOrigin: string) => void,
  parentOrigin: string | null,
  currentRevision: () => number,
  onTooLarge: () => void
): Send {
  return (type, payload, options) => {
    if (!parentOrigin) {
      return undefined;
    }
    const envelope = buildEnvelope(type, payload, currentRevision(), options);
    if (!envelope) {
      onTooLarge();
      return undefined;
    }
    post(envelope, parentOrigin);
    return envelope.message_id;
  };
}
