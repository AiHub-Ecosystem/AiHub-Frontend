import { createHmac } from "node:crypto";
import { isIP } from "node:net";

import { isDemoUserIdentity } from "@/lib/demo-identity";
import {
  DEMO_ENVIRONMENTS,
  demoEnvironmentHost,
  type DemoEnvironment,
} from "@/lib/demo-environments";

export class DemoBoundaryError extends Error {
  constructor() {
    super("demo-host-unavailable");
    this.name = "DemoBoundaryError";
  }
}

export class DemoCredentialError extends Error {
  constructor(readonly code: "UNAUTHORIZED" | "INVALID_USER_IDENTITY") {
    super(code);
    this.name = "DemoCredentialError";
  }
}

const BASE_URL_VARIABLE: Record<DemoEnvironment, string> = {
  sandbox: "AIHUB_SANDBOX_BASE_URL",
  production: "AIHUB_PRODUCTION_BASE_URL",
};

const MOCK_URL_VARIABLE: Record<DemoEnvironment, string> = {
  sandbox: "AIHUB_SANDBOX_E2E_MOCK_BASE_URL",
  production: "AIHUB_PRODUCTION_E2E_MOCK_BASE_URL",
};

const TIER_SECRET_VARIABLE: Record<DemoEnvironment, string> = {
  sandbox: "AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET",
  production: "AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET",
};

function e2eTesting() {
  return process.env.E2E_TESTING === "1";
}

function productionLike() {
  // The e2e servers run a production build; E2E_TESTING marks that context
  // (real deployments never set it), so the fail-closed production demands
  // in demoBffHeaders do not apply there.
  return (
    !e2eTesting() &&
    (process.env.NODE_ENV === "production" ||
      ["production", "staging"].includes(
        process.env.APP_ENV?.toLowerCase() ?? ""
      ))
  );
}

/**
 * Attach the server-only BFF credential and the rightmost address appended by
 * the trusted ingress proxy; EduAI uses that address for visitor-scoped abuse
 * counters instead of grouping all demo visitors under one BFF egress IP.
 */
export function demoBffHeaders(
  request: Request,
  environment: DemoEnvironment,
  purpose?: "trial-issuance" | "trusted-visitor"
): HeadersInit {
  const baseUrl = process.env.AIHUB_BASE_URL?.trim();
  let ownEnvironment: DemoEnvironment | undefined;
  try {
    const origin = new URL(baseUrl ?? "").origin;
    ownEnvironment = DEMO_ENVIRONMENTS.find(
      (tier) => origin === new URL(demoEnvironmentHost(tier)).origin
    );
  } catch {
    // A missing or non-URL account base URL cannot identify this site's tier.
  }

  const mockBaseUrl = process.env[BASE_URL_VARIABLE[environment]]
    ?.trim()
    .replace(/\/+$/, "");
  const configuredMock = process.env[MOCK_URL_VARIABLE[environment]]
    ?.trim()
    .replace(/\/+$/, "");
  const usingConfiguredMock =
    (process.env.NODE_ENV === "development" || e2eTesting()) &&
    mockBaseUrl === configuredMock &&
    mockBaseUrl === baseUrl?.replace(/\/+$/, "");
  const secret = (
    ownEnvironment === environment || usingConfiguredMock
      ? process.env.AIHUB_WEB_SESSION_CLIENT_SECRET
      : process.env[TIER_SECRET_VARIABLE[environment]]
  )?.trim();
  const required = purpose !== undefined || productionLike();
  if (required && !secret) throw new DemoBoundaryError();

  const forwardedIp = (
    purpose
      ? request.headers.get("x-real-ip")
      : request.headers.get("x-forwarded-for")?.split(",").at(-1)
  )?.trim();
  const validIp = forwardedIp && isIP(forwardedIp) !== 0;
  if (!validIp && required) throw new DemoBoundaryError();

  const clientSecret =
    secret && purpose === "trial-issuance"
      ? createHmac("sha256", secret)
          .update("aihub-sandbox-trial-issuance:v1")
          .digest("base64url")
      : secret;
  return {
    ...(clientSecret ? { "X-AIHUB-Client-Secret": clientSecret } : {}),
    "X-AIHUB-Visitor-IP": validIp ? forwardedIp : "127.0.0.1",
  };
}

/**
 * The BFF calls only the fixed HTTPS host of the environment the demo selected.
 * A missing or unpinned base URL is an error, never a fallback to the other
 * environment's host: silently switching tiers is what this boundary forbids
 * (ADR-0018).
 */
export function resolveDemoBaseUrl(
  environment: DemoEnvironment,
  allowDevelopmentMock = true
) {
  const rawBaseUrl = process.env[BASE_URL_VARIABLE[environment]]
    ?.trim()
    .replace(/\/+$/, "");
  if (!rawBaseUrl) throw new DemoBoundaryError();

  let baseUrl: URL;
  try {
    baseUrl = new URL(rawBaseUrl);
  } catch {
    throw new DemoBoundaryError();
  }

  const isPinned =
    baseUrl.protocol === "https:" &&
    baseUrl.hostname.toLowerCase() ===
      new URL(demoEnvironmentHost(environment)).hostname &&
    baseUrl.port === "";
  const e2eMockBaseUrl = process.env[MOCK_URL_VARIABLE[environment]]
    ?.trim()
    .replace(/\/+$/, "");
  const isConfiguredMock =
    allowDevelopmentMock &&
    (process.env.NODE_ENV === "development" || e2eTesting()) &&
    rawBaseUrl === e2eMockBaseUrl &&
    baseUrl.protocol === "http:" &&
    baseUrl.hostname === "127.0.0.1" &&
    !baseUrl.username &&
    !baseUrl.password;

  if (
    (!isPinned && !isConfiguredMock) ||
    baseUrl.pathname !== "/" ||
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new DemoBoundaryError();
  }

  return rawBaseUrl;
}

export function readDemoApiKey(request: Request) {
  const value = request.headers.get("x-demo-api-key")?.trim();
  if (!value || value.length > 512)
    throw new DemoCredentialError("UNAUTHORIZED");
  return value;
}

export function readDemoUserIdentity(request: Request) {
  const value = request.headers.get("x-demo-user-identity");
  if (!isDemoUserIdentity(value)) {
    throw new DemoCredentialError("INVALID_USER_IDENTITY");
  }
  return value;
}

/**
 * The environment the demo selected, as the browser states it. It only chooses
 * the host below; the key and the Organization's policy stay authoritative.
 * A route that reads it rejects anything else with its own invalid-request
 * error, because a wrong tier is the caller's mistake, not a boundary breach.
 */
export function isDemoEnvironment(
  value: string | null | undefined
): value is DemoEnvironment {
  return DEMO_ENVIRONMENTS.some((environment) => environment === value);
}

/** The raw environment header; callers validate it with their own error. */
export function readDemoEnvironment(request: Request) {
  return request.headers.get("x-demo-environment")?.trim() ?? "";
}

/** This site's origin as the browser sees it, behind the ingress proxy. */
export function requestOrigin(request: Request) {
  const requestUrl = new URL(request.url);
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const protocol = forwardedProto || requestUrl.protocol.slice(0, -1);
  const host = request.headers.get("host") || requestUrl.host;
  return new URL(`${protocol}://${host}`).origin;
}

/** CSRF guard for the same-origin Browser-to-BFF requests. */
export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  try {
    return new URL(origin).origin === requestOrigin(request);
  } catch {
    return false;
  }
}
