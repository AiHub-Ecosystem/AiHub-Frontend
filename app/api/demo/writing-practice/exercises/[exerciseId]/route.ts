import {
  readPracticeAttemptHistory,
  readPracticeExercise,
} from "@/lib/writing-practice-gateway";
import { handlePracticeRequest } from "@/lib/writing-practice-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type RouteContext = { params: Promise<{ exerciseId: string }> };

/** Reopens one stored exercise with its attempt history (ADR-0254 d10, d21). */
export async function GET(request: Request, context: RouteContext) {
  const { exerciseId } = await context.params;
  return handlePracticeRequest(
    request,
    async (session) => {
      session.exerciseId = exerciseId;
      const exercise = await readPracticeExercise(request, exerciseId);
      const history = await readPracticeAttemptHistory(request, exerciseId);
      return { exercise, attempts: history.attempts };
    },
    "The exercise could not be reopened."
  );
}
