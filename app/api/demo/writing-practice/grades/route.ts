import { gradePracticeQuestion } from "@/lib/writing-practice-gateway";
import { handlePracticeRequest } from "@/lib/writing-practice-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: Request) {
  return handlePracticeRequest(
    request,
    async (session) => {
      const body: unknown = await request.json().catch(() => null);
      return gradePracticeQuestion(request, session, body);
    },
    "The grade could not be completed."
  );
}
