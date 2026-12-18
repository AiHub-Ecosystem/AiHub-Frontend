import { replayPendingOperations } from "@/lib/writing-practice-gateway";
import { handlePracticeRequest } from "@/lib/writing-practice-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 70;

/**
 * Reload recovery (ADR-0254 decision 32): replay every pending operation
 * with its original key, then report what this session holds.
 */
export async function POST(request: Request) {
  return handlePracticeRequest(
    request,
    async (session) => {
      const replayed = await replayPendingOperations(request, session);
      return {
        session_id: session.sessionId,
        exercise_id: session.exerciseId,
        replayed,
      };
    },
    "The session could not be recovered."
  );
}
