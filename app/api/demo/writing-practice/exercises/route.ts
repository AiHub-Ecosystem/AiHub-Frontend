import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import { isSameOrigin } from "@/lib/demo-gateway";
import {
  createOrReopenPracticeExercise,
  PracticeBoundaryError,
  PracticeUpstreamError,
} from "@/lib/writing-practice-gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 70;

const STATUS_BY_CODE: Record<string, number> = {
  INVALID_REQUEST: 400,
  INVALID_USER_IDENTITY: 400,
  UNAUTHORIZED: 401,
  AI_SERVICE_CONTRACT_VIOLATION: 502,
  AI_SERVICE_UNAVAILABLE: 503,
};

function noStore(json: unknown, status: number) {
  return NextResponse.json(json, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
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
  try {
    const body: unknown = await request.json().catch(() => null);
    const data = await createOrReopenPracticeExercise(request, body);
    return noStore({ data, meta: { request_id: requestId } }, 200);
  } catch (error) {
    if (error instanceof PracticeUpstreamError) {
      return noStore(
        {
          error: {
            code: error.code,
            message: "AIHUB could not create the exercise.",
            retryable: error.retryable,
            ...(error.retryAfterMs === undefined
              ? {}
              : { retry_after_ms: error.retryAfterMs }),
          },
          meta: { request_id: requestId },
        },
        error.status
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
          message: "The exercise could not be created.",
          retryable: false,
        },
        meta: { request_id: requestId },
      },
      STATUS_BY_CODE[code] ?? 503
    );
  }
}
