import { NextResponse } from "next/server";
import { findErrorCode, TOPIC_LABELS, type Topic } from "@/data/aiwriting";
import {
  generateExercise,
  validateGenerateRequest,
  type GenerateRequest,
} from "@/data/demo-mock";
import { isSameOrigin } from "@/lib/demo-gateway";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { detail: [{ msg: "Yêu cầu không hợp lệ." }] },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const errors = validateGenerateRequest(body);
  if (errors.length > 0) {
    return NextResponse.json({ detail: errors }, { status: 422 });
  }

  const req = body as GenerateRequest;

  // 1. Try calling the real Backend Exercise Generator
  try {
    const backendUrl =
      process.env.API_BASE_URL ||
      process.env.BACKEND_URL ||
      "http://localhost:3020";
    const backendRes = await fetch(
      `${backendUrl.replace(/\/$/, "")}/create-micro-exercise`,
      {
        method: "POST",
        signal: AbortSignal.timeout(60_000),
        headers: {
          "Content-Type": "application/json",
          "x-client-id": "demo-sandbox",
        },
        body: JSON.stringify({
          task_id: `task_${req.writingTask}`,
          topic: req.topic,
          criterion: req.criterion,
          error_code: req.errorCode,
          // Fixed server-side: this route is anonymous, so the caller must not
          // choose how much generation one request buys.
          num_questions: 3,
        }),
      }
    );

    if (backendRes.ok) {
      const json = await backendRes.json();
      if (json.data) {
        return NextResponse.json(json);
      }
    }
  } catch {
    // Fallback to local mock generator if backend is unreachable
  }

  // 2. Fallback to mock exercise generator
  const errorCode = findErrorCode(req.criterion, req.errorCode)!;
  await new Promise((resolve) => setTimeout(resolve, 300));
  return NextResponse.json(
    generateExercise(req, TOPIC_LABELS[req.topic as Topic], errorCode)
  );
}
