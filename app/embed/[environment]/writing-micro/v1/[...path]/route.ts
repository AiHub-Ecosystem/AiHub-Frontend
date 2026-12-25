import { isDemoEnvironment } from "@/lib/demo-gateway";
import { proxyWritingEmbed } from "@/lib/writing-embed-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

type RouteContext = {
  params: Promise<{ environment: string; path: string[] }>;
};

export async function GET(request: Request, context: RouteContext) {
  const { environment, path } = await context.params;
  if (!isDemoEnvironment(environment)) {
    return new Response(null, { status: 404 });
  }
  return proxyWritingEmbed(request, environment, path);
}
