import { aihubFetch } from "@/lib/aihub-fetch";
import type { DemoEnvironment } from "@/lib/demo-environments";
import { requestOrigin, resolveDemoBaseUrl } from "@/lib/demo-gateway";

/**
 * Serves the AIHUB-hosted iframe entry and its bundle under this site's own
 * origin (aihub-be ADR-0254 decision 30), so the browser never contacts AIHUB.
 * AIHUB still decides who may frame the entry: its Content-Security-Policy is
 * passed through unchanged and a refusal stays a refusal.
 */

const EMBED_ID_VARIABLE: Record<DemoEnvironment, string> = {
  sandbox: "AIHUB_SANDBOX_WRITING_EMBED_ID",
  production: "AIHUB_PRODUCTION_WRITING_EMBED_ID",
};

const PASSED_HEADERS = [
  "content-type",
  "content-security-policy",
  "cache-control",
];

export function writingEmbedId(environment: DemoEnvironment) {
  return process.env[EMBED_ID_VARIABLE[environment]]?.trim() || null;
}

function refuse(status: 404 | 502) {
  return new Response(null, {
    status,
    headers: {
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Cache-Control": "no-store",
    },
  });
}

/** The upstream path and query of an embed file, or null when it is not one. */
function upstreamPath(
  request: Request,
  environment: DemoEnvironment,
  path: readonly string[]
) {
  if (
    path.length === 0 ||
    path.some(
      (segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || /^\.+$/.test(segment)
    )
  ) {
    return null;
  }
  if (path.length > 1 || path[0] !== "index.html") return path.join("/");
  // Only this site's own pages may frame the copy served from this origin,
  // even if the embed configuration allowlists other parents too.
  const embedId = writingEmbedId(environment);
  const parent = new URL(request.url).searchParams.get("parent");
  if (embedId === null || parent === null || parent !== requestOrigin(request))
    return null;
  return `?${new URLSearchParams({ e: embedId, parent })}`;
}

export async function proxyWritingEmbed(
  request: Request,
  environment: DemoEnvironment,
  path: readonly string[]
): Promise<Response> {
  const target = upstreamPath(request, environment, path);
  if (target === null) return refuse(404);
  let upstream: Response;
  try {
    upstream = await aihubFetch(
      request.headers,
      `${resolveDemoBaseUrl(environment)}/embed/writing-micro/v1/${target}`,
      {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      }
    );
  } catch {
    return refuse(502);
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    return refuse(upstream.status === 404 ? 404 : 502);
  }
  const headers = new Headers();
  for (const name of PASSED_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(upstream.body, { status: 200, headers });
}
