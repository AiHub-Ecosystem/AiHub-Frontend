import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import {
  DemoCredentialError,
  isSameOrigin,
  readDemoUserIdentity,
} from "@/lib/demo-gateway";
import {
  PracticeBoundaryError,
  PracticeUpstreamError,
} from "@/lib/writing-practice-gateway";
import {
  openPracticeSession,
  practiceCookie,
  type PracticeSession,
} from "@/lib/writing-practice-store";

const STATUS_BY_CODE: Record<string, number> = {
  INVALID_REQUEST: 400,
  INVALID_USER_IDENTITY: 400,
  UNAUTHORIZED: 401,
  AI_SERVICE_CONTRACT_VIOLATION: 502,
  AI_SERVICE_UNAVAILABLE: 503,
};

function noStore(json: unknown, status: number, setCookie?: string) {
  return NextResponse.json(json, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(setCookie === undefined ? {} : { "Set-Cookie": setCookie }),
    },
  });
}

/**
 * The common boundary of the practice BFF routes: same-origin only, one
 * server-side session per browser (its token in an HttpOnly cookie), and the
 * EduAI error kept intact so the iframe can show its code and retry hint.
 */
export async function handlePracticeRequest(
  request: Request,
  handle: (session: PracticeSession) => Promise<unknown>,
  failureMessage: string
) {
  const requestId = `req_${randomUUID()}`;
  if (!isSameOrigin(request)) {
    return noStore(
      {
        error: { code: "FORBIDDEN", message: "Forbidden", retryable: false },
        meta: { request_id: requestId },
      },
      403
    );
  }

  let identity: string;
  try {
    identity = readDemoUserIdentity(request);
  } catch (error) {
    const code =
      error instanceof DemoCredentialError
        ? error.code
        : "INVALID_USER_IDENTITY";
    return noStore(
      {
        error: {
          code,
          message: failureMessage,
          retryable: false,
        },
        meta: { request_id: requestId },
      },
      STATUS_BY_CODE[code] ?? 400
    );
  }

  const { token, session } = openPracticeSession(request, identity);
  const cookie = practiceCookie(token);
  try {
    const data = await handle(session);
    return noStore({ data, meta: { request_id: requestId } }, 200, cookie);
  } catch (error) {
    if (error instanceof PracticeUpstreamError) {
      return noStore(
        {
          error: {
            code: error.code,
            message: failureMessage,
            retryable: error.retryable,
            ...(error.retryAfterMs === undefined
              ? {}
              : { retry_after_ms: error.retryAfterMs }),
          },
          meta: { request_id: requestId },
        },
        error.status,
        cookie
      );
    }
    const code =
      error instanceof PracticeBoundaryError
        ? error.code
        : "AI_SERVICE_UNAVAILABLE";
    return noStore(
      {
        error: {
          code,
          message: failureMessage,
          retryable: false,
        },
        meta: { request_id: requestId },
      },
      STATUS_BY_CODE[code] ?? 503,
      cookie
    );
  }
}
