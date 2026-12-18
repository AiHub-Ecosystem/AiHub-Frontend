import { createOrReopenPracticeExercise } from "@/lib/writing-practice-gateway";
import { handlePracticeRequest } from "@/lib/writing-practice-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 70;

export async function POST(request: Request) {
  return handlePracticeRequest(
    request,
    async (session) => {
      const body: unknown = await request.json().catch(() => null);
      return createOrReopenPracticeExercise(request, session, body);
    },
    "The exercise could not be created."
  );
}
