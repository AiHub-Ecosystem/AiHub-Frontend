export type WritingEmbedEnvironment = "production" | "sandbox";

export type WritingEmbedOriginConfiguration = {
  environment: WritingEmbedEnvironment;
  embed_id: string | null;
  origins: string[];
};

export type WritingEmbedOriginList = {
  origin_limit: 20;
  configurations: [
    WritingEmbedOriginConfiguration,
    WritingEmbedOriginConfiguration,
  ];
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseConfiguration(
  value: unknown,
  environment: WritingEmbedEnvironment
): WritingEmbedOriginConfiguration | null {
  const row = record(value);
  return row?.environment === environment &&
    (row.embed_id === null ||
      (typeof row.embed_id === "string" && row.embed_id.length > 0)) &&
    Array.isArray(row.origins) &&
    row.origins.every((origin) => typeof origin === "string")
    ? {
        environment,
        embed_id: row.embed_id as string | null,
        origins: row.origins as string[],
      }
    : null;
}

export function parseWritingEmbedOriginList(
  value: unknown
): WritingEmbedOriginList | null {
  const data = record(record(value)?.data);
  if (data?.origin_limit !== 20 || !Array.isArray(data.configurations))
    return null;
  const production = parseConfiguration(data.configurations[0], "production");
  const sandbox = parseConfiguration(data.configurations[1], "sandbox");
  return data.configurations.length === 2 && production && sandbox
    ? { origin_limit: 20, configurations: [production, sandbox] }
    : null;
}

export function parseWritingEmbedOriginConfiguration(
  value: unknown,
  environment: WritingEmbedEnvironment
): WritingEmbedOriginConfiguration | null {
  const data = record(record(value)?.data);
  return parseConfiguration(data, environment);
}

/**
 * HTTPS origins use lowercase ASCII DNS labels or IPv4 and an optional
 * non-default port. Sandbox alone accepts localhost over HTTP with a port.
 */
export function validWritingEmbedOrigin(
  value: string,
  environment: WritingEmbedEnvironment
) {
  if (value.length < 1 || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === "https:") {
    const rawOrigin = /^https:\/\/([^/?#]+)$/u.exec(value)?.[1] ?? "";
    const parsedAuthority = url.port
      ? `${url.hostname}:${url.port}`
      : url.hostname;
    if (rawOrigin !== parsedAuthority) return false;
    const rawHost = rawOrigin.replace(/:[0-9]+$/u, "");
    return safeHost(rawHost);
  }
  const local = /^http:\/\/localhost:([0-9]+)$/u.exec(value);
  return (
    environment === "sandbox" &&
    url.protocol === "http:" &&
    url.hostname === "localhost" &&
    local !== null &&
    Number(local[1]) <= 65535
  );
}

function safeHost(hostname: string) {
  if (/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/u.test(hostname))
    return hostname.split(".").every((part) => Number(part) <= 255);
  return (
    hostname.length <= 253 &&
    hostname
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))
  );
}

/** Pasted page addresses can be reduced to the origin before validation. */
export function writingEmbedOriginSuggestion(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}
