import { readPracticeImage } from "@/lib/writing-practice-image";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

type RouteContext = {
  params: Promise<{ exerciseId: string; questionNo: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  const { exerciseId, questionNo } = await context.params;
  return readPracticeImage(request, exerciseId, questionNo);
}
