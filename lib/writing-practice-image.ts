import { resumePracticeSessionByCookie } from "@/lib/writing-practice-store";

/**
 * Question images for the iframe, whose policy loads images from its own
 * origin only. The BFF fetches one solely from the published chart host, so a
 * URL in an exercise can never point this server at another address.
 */

const CHART_ORIGIN = "https://s3.wispace.app";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function isProxiedImageUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  let origin: string;
  try {
    origin = new URL(value).origin;
  } catch {
    return false;
  }
  return (
    origin === CHART_ORIGIN ||
    // The e2e mock serves its own chart; real deployments never set this.
    (process.env.E2E_TESTING === "1" &&
      origin === process.env.AIHUB_SANDBOX_E2E_MOCK_BASE_URL)
  );
}

export function practiceImagePath(exerciseId: string, questionNo: number) {
  return `/app/api/demo/writing-practice/exercises/${exerciseId}/images/${questionNo}`;
}

function missing(status: 404 | 502) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * An `<img>` cannot send the demo headers, so the HttpOnly session cookie
 * alone selects the image, and only one of the exercise that session holds.
 */
export async function readPracticeImage(
  request: Request,
  exerciseId: string,
  questionNo: string
): Promise<Response> {
  const session = resumePracticeSessionByCookie(request);
  const url =
    session?.exerciseId === exerciseId
      ? session.images.get(Number(questionNo))
      : undefined;
  if (url === undefined) return missing(404);
  try {
    const upstream = await fetch(url, {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    });
    const type = upstream.headers.get("content-type")?.split(";")[0]?.trim();
    if (
      !upstream.ok ||
      type === undefined ||
      !IMAGE_TYPES.includes(type) ||
      Number(upstream.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES
    ) {
      await upstream.body?.cancel();
      return missing(502);
    }
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE_BYTES) return missing(502);
    return new Response(bytes, {
      headers: {
        "Content-Type": type,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return missing(502);
  }
}
