import {
  catalogEndpoint,
  isCallable,
  type CatalogEndpoint,
} from "@/data/console-catalog";
import {
  DEMO_ENVIRONMENTS,
  demoEnvironmentHost,
  type DemoEnvironment,
} from "@/lib/demo-environments";

/**
 * What the Playground sends the relay. The browser names an endpoint by its
 * catalog id and supplies values; it never supplies a URL, so the relay can
 * only reach the catalog's paths on the two pinned hosts.
 */
export type RelayInput = {
  endpointId: unknown;
  environment: unknown;
  values: unknown;
  body: unknown;
  /** The caller's own file, named; without one, the catalog's sample is sent. */
  fileName?: string;
};

export type RelayRequest = {
  endpoint: CatalogEndpoint;
  environment: DemoEnvironment;
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body: string | undefined;
  /** A multipart body instead: its text fields, and the file to attach. */
  form?: {
    fields: [string, string][];
    /** `url` is null for a file the caller supplies. */
    file: { field: string; url: string | null; name: string };
  };
};

export type RelayRefusal =
  | "UNKNOWN_ENDPOINT"
  | "ENDPOINT_NOT_CALLABLE"
  | "INVALID_ENVIRONMENT"
  | "INVALID_PARAMETER"
  | "INVALID_BODY";

export const MAX_RELAY_BODY_CHARS = 200_000;
export const MAX_API_KEY_CHARS = 512;

/** One path segment or header value: no slash, space or control character. */
const SAFE_VALUE = /^[A-Za-z0-9._~:@+=-]{1,512}$/u;
const SAFE_QUERY_VALUE = /^[A-Za-z0-9._~:@+=,-]{1,512}$/u;
/** Free text such as a signed User Assertion (a JWT) or an end-user ID. */
const HEADER_VALUE = /^[\x21-\x7e]{1,4096}$/u;

export function isRelayEnvironment(value: unknown): value is DemoEnvironment {
  return DEMO_ENVIRONMENTS.some((environment) => environment === value);
}

function refuse(reason: RelayRefusal) {
  return { ok: false as const, reason };
}

/** Form fields come from one flat JSON object of text and numbers. */
function formFields(value: unknown): [string, string][] | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const fields: [string, string][] = [];
  for (const [name, item] of Object.entries(value)) {
    if (!/^[a-z_]{1,64}$/u.test(name)) return null;
    if (typeof item !== "string" && typeof item !== "number") return null;
    fields.push([name, String(item)]);
  }
  return fields;
}

/** A pasted key must be one header-safe token, never a multi-line value. */
export function isPlausibleApiKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_API_KEY_CHARS &&
    /^[\x21-\x7e]+$/u.test(value)
  );
}

export function buildRelayRequest(
  input: RelayInput
): { ok: true; request: RelayRequest } | { ok: false; reason: RelayRefusal } {
  if (typeof input.endpointId !== "string") return refuse("UNKNOWN_ENDPOINT");
  const endpoint = catalogEndpoint(input.endpointId);
  if (!endpoint) return refuse("UNKNOWN_ENDPOINT");
  if (!isCallable(endpoint)) return refuse("ENDPOINT_NOT_CALLABLE");
  if (!isRelayEnvironment(input.environment))
    return refuse("INVALID_ENVIRONMENT");
  const values =
    typeof input.values === "object" &&
    input.values !== null &&
    !Array.isArray(input.values)
      ? (input.values as Record<string, unknown>)
      : {};

  let path = endpoint.path;
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  for (const param of endpoint.params) {
    const raw = values[param.name];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) {
      if (param.required) return refuse("INVALID_PARAMETER");
      continue;
    }
    if (param.location === "path") {
      if (!SAFE_VALUE.test(value)) return refuse("INVALID_PARAMETER");
      path = path.replace(`{${param.name}}`, encodeURIComponent(value));
    } else if (param.location === "query") {
      if (!SAFE_QUERY_VALUE.test(value)) return refuse("INVALID_PARAMETER");
      query.set(param.name, value);
    } else {
      if (!HEADER_VALUE.test(value)) return refuse("INVALID_PARAMETER");
      headers[param.name] = value;
    }
  }
  if (path.includes("{")) return refuse("INVALID_PARAMETER");

  let body: string | undefined;
  let form: RelayRequest["form"];
  if (endpoint.body) {
    if (
      typeof input.body !== "string" ||
      input.body.length > MAX_RELAY_BODY_CHARS
    )
      return refuse("INVALID_BODY");
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.body);
    } catch {
      return refuse("INVALID_BODY");
    }
    if (endpoint.body.kind === "json") {
      body = JSON.stringify(parsed);
      headers["Content-Type"] = "application/json";
    } else {
      const { file } = endpoint.body;
      const fields = formFields(parsed);
      if (!fields || fields.some(([name]) => name === file.field))
        return refuse("INVALID_BODY");
      // No Content-Type: fetch and curl each write their own boundary.
      form = {
        fields,
        file: input.fileName
          ? { field: file.field, url: null, name: input.fileName }
          : file,
      };
    }
  }

  const search = query.toString();
  return {
    ok: true,
    request: {
      endpoint,
      environment: input.environment,
      url: `${demoEnvironmentHost(input.environment)}${path}${
        search ? `?${search}` : ""
      }`,
      method: endpoint.method,
      headers,
      body,
      form,
    },
  };
}

/** The response fields the Playground shows; the key is never part of it. */
export type RelayResult = {
  status: number;
  statusText: string;
  elapsedMs: number;
  requestId: string | null;
  contentType: string | null;
  body: string;
  truncated: boolean;
};

export const MAX_RELAY_RESPONSE_BYTES = 512 * 1024;

/** Reads at most `maxBytes` of a response and says whether it stopped early. */
export async function readCappedText(
  response: Response,
  maxBytes = MAX_RELAY_RESPONSE_BYTES
): Promise<{ text: string; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: "", truncated: false };
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return { text: text + decoder.decode(), truncated };
}

/**
 * A copyable curl with the key as a variable, never the pasted key itself. The
 * header is there whether or not a key was pasted: outside the Console there is
 * no server-held Sandbox key to fall back on.
 */
export function relayCurl(request: RelayRequest): string {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const lines = [`curl --request ${request.method} '${request.url}'`];
  if (request.endpoint.auth === "key")
    lines.push(`  --header 'X-API-Key: '"$API_KEY"`);
  for (const [name, value] of Object.entries(request.headers))
    lines.push(`  --header ${quote(`${name}: ${value}`)}`);
  if (request.body !== undefined)
    lines.push(`  --data-raw ${quote(request.body)}`);
  if (!request.form) return lines.join(" \\\n");

  const { fields, file } = request.form;
  // curl ends an unquoted file name at a comma or semicolon.
  const name = /^[\w.-]+$/u.test(file.name)
    ? file.name
    : `"${file.name.replace(/["\\]/gu, "\\$&")}"`;
  lines.push(`  --form ${quote(`${file.field}=@${name}`)}`);
  for (const [name, value] of fields)
    lines.push(`  --form-string ${quote(`${name}=${value}`)}`);
  if (!file.url) return lines.join(" \\\n");
  // The sample file first, so the command runs with nothing but the key.
  return [
    `curl --fail --silent --show-error --output '${file.name}' '${file.url}' && \\`,
    lines.join(" \\\n"),
  ].join("\n");
}
