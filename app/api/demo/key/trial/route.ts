import { randomUUID } from "node:crypto";
import { aihubFetch } from "@/lib/aihub-fetch";
import { aihubErrorMessage } from "@/data/aihub-contract/error-code-policy";
import { readBoundedRequestBody } from "@/lib/bounded-request-body";
import {
  demoBffHeaders,
  isSameOrigin,
  resolveDemoBaseUrl,
} from "@/lib/demo-gateway";
import { readWritingTrialGrant } from "@/lib/writing-trial";

export const runtime = "nodejs";

function noStore(payload: unknown, status: number) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const requestId = `req_${randomUUID()}`;
  const meta = { request_id: requestId };
  try {
    if (!isSameOrigin(request)) throw new Error();
    await readBoundedRequestBody(request, 0);
  } catch {
    return noStore(
      {
        error: { code: "INVALID_REQUEST", message: "Yêu cầu không hợp lệ." },
        meta,
      },
      400
    );
  }

  try {
    const baseUrl = resolveDemoBaseUrl("production", false);
    const response = await aihubFetch(
      request.headers,
      `${baseUrl}/v1/sandbox/demo/api-keys/trial`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Correlation-Id": requestId,
          ...demoBffHeaders(request, "production", "trial-issuance"),
        },
        body: "{}",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      }
    );
    const payload = await response.json().catch(() => null);
    const upstreamId: unknown = payload?.meta?.request_id;
    const responseMeta =
      typeof upstreamId === "string" ? { request_id: upstreamId } : meta;
    if (response.status === 201) {
      const data = readWritingTrialGrant(payload);
      if (data) return noStore({ data, meta: responseMeta }, 201);
      return noStore(
        {
          error: {
            code: "AI_SERVICE_CONTRACT_VIOLATION",
            message: "EduAI trả thông tin mã dùng thử không hợp lệ.",
          },
          meta,
        },
        502
      );
    }

    if (!response.ok && typeof payload?.error?.code === "string") {
      const { code, retryable, retry_after_ms } = payload.error;
      return noStore(
        {
          error: {
            code,
            message: aihubErrorMessage(code),
            ...(typeof retryable === "boolean" ? { retryable } : {}),
            ...(typeof retry_after_ms === "number" ? { retry_after_ms } : {}),
          },
          meta: responseMeta,
        },
        response.status
      );
    }
  } catch {
    // A failed transport cannot tell us whether a grant was issued.
  }
  return noStore(
    {
      error: {
        code: "AI_SERVICE_UNAVAILABLE",
        message: "Hiện chưa thể cấp mã API dùng thử.",
      },
      meta,
    },
    503
  );
}
