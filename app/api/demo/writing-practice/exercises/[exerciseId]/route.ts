import { reopenPracticeExercise } from "@/lib/writing-practice-gateway";
import { handlePracticeRequest } from "@/lib/writing-practice-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type RouteContext = { params: Promise<{ exerciseId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { exerciseId } = await context.params;
  return handlePracticeRequest(
    request,
    (session) => reopenPracticeExercise(request, session, exerciseId),
    "The exercise could not be reopened."
  );
}
