import { currentLegalDocumentVersions } from "@/lib/legal-acceptance";

export async function GET() {
  const versions = currentLegalDocumentVersions();
  if (!versions)
    return Response.json(
      { error: { code: "LEGAL_ACCEPTANCE_UNAVAILABLE" } },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  return Response.json(
    { data: versions },
    { headers: { "Cache-Control": "no-store" } }
  );
}
