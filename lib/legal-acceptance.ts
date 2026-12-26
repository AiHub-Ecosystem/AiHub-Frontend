export type LegalDocumentVersions = {
  terms_of_service_version: string;
  privacy_policy_version: string;
};

export type LegalAcceptanceStatus = {
  current: {
    terms_of_service: string;
    privacy_policy: string;
  };
  accepted: {
    terms_of_service: string | null;
    privacy_policy: string | null;
  };
  requires_acceptance: boolean;
};

const VERSION_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const DEVELOPMENT_VERSION = "2026-01-01-dev";

export function currentLegalDocumentVersions(): LegalDocumentVersions | null {
  const fallback =
    process.env.NODE_ENV === "production" ? undefined : DEVELOPMENT_VERSION;
  const terms = process.env.AIHUB_TERMS_VERSION ?? fallback;
  const privacy = process.env.AIHUB_PRIVACY_POLICY_VERSION ?? fallback;
  if (
    !terms ||
    !VERSION_PATTERN.test(terms) ||
    !privacy ||
    !VERSION_PATTERN.test(privacy)
  )
    return null;
  return {
    terms_of_service_version: terms,
    privacy_policy_version: privacy,
  };
}

export function isLegalDocumentVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION_PATTERN.test(value);
}

export function isLegalAcceptanceStatus(
  value: unknown
): value is LegalAcceptanceStatus {
  if (!value || typeof value !== "object") return false;
  const status = value as Partial<LegalAcceptanceStatus>;
  return (
    !!status.current &&
    isLegalDocumentVersion(status.current.terms_of_service) &&
    isLegalDocumentVersion(status.current.privacy_policy) &&
    !!status.accepted &&
    (status.accepted.terms_of_service === null ||
      isLegalDocumentVersion(status.accepted.terms_of_service)) &&
    (status.accepted.privacy_policy === null ||
      isLegalDocumentVersion(status.accepted.privacy_policy)) &&
    typeof status.requires_acceptance === "boolean"
  );
}
