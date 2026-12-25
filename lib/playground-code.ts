import { relayCurl, type RelayRequest } from "@/lib/playground-relay";

export const CODE_LANGUAGES = [
  { id: "curl", label: "cURL" },
  { id: "node", label: "Node.js" },
  { id: "python", label: "Python" },
] as const;

export type CodeLanguage = (typeof CODE_LANGUAGES)[number]["id"];

/** A grade may take 125 seconds, so a shorter client timeout would lose it. */
const POST_TIMEOUT_SECONDS = 130;
const GET_TIMEOUT_SECONDS = 30;

/** A JSON value as a Python literal. */
function python(value: unknown, indent = ""): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value !== "object") return JSON.stringify(value);
  const inner = `${indent}    `;
  if (Array.isArray(value))
    return value.length
      ? `[\n${value.map((item) => `${inner}${python(item, inner)},\n`).join("")}${indent}]`
      : "[]";
  const entries = Object.entries(value);
  return entries.length
    ? `{\n${entries
        .map(
          ([name, item]) =>
            `${inner}${JSON.stringify(name)}: ${python(item, inner)},\n`
        )
        .join("")}${indent}}`
    : "{}";
}

/**
 * Header lines for a program. An Idempotency-Key the Console made up becomes a
 * call that makes a new one: a fixed UUID pasted into an application would
 * answer 409 from the second submission on.
 */
function headerLines(
  request: RelayRequest,
  generated: string,
  keyExpression: string,
  uuidExpression: string,
  indent: string
) {
  return [
    ...(request.endpoint.auth === "key"
      ? [`${indent}"X-API-Key": ${keyExpression},`]
      : []),
    ...Object.entries(request.headers).map(
      ([name, value]) =>
        `${indent}${JSON.stringify(name)}: ${
          value === generated ? uuidExpression : JSON.stringify(value)
        },`
    ),
  ];
}

function nodeCode(request: RelayRequest, generated: string): string {
  const lines: string[] = [];
  const options: string[] = [];
  if (request.method === "POST") options.push(`  method: "POST",`);
  const headers = headerLines(
    request,
    generated,
    "process.env.API_KEY",
    "crypto.randomUUID()",
    "    "
  );
  if (headers.length) options.push("  headers: {", ...headers, "  },");
  if (request.body !== undefined) {
    lines.push(
      `const payload = ${JSON.stringify(JSON.parse(request.body), null, 2)};`,
      ""
    );
    options.push("  body: JSON.stringify(payload),");
  }
  if (request.form) {
    const { fields, file } = request.form;
    lines.push(
      ...(file.url
        ? [
            `const response = await fetch(${JSON.stringify(file.url)});`,
            "const audio = await response.blob();",
          ]
        : [
            'import { openAsBlob } from "node:fs";',
            "",
            `const audio = await openAsBlob(${JSON.stringify(file.name)});`,
          ]),
      "const form = new FormData();",
      `form.append(${JSON.stringify(file.field)}, audio, ${JSON.stringify(file.name)});`,
      ...fields.map(
        ([name, value]) =>
          `form.append(${JSON.stringify(name)}, ${JSON.stringify(value)});`
      ),
      ""
    );
    options.push("  body: form,");
  }
  lines.push(
    options.length
      ? `const res = await fetch(${JSON.stringify(request.url)}, {\n${options.join("\n")}\n});`
      : `const res = await fetch(${JSON.stringify(request.url)});`,
    "",
    "const result = await res.json();",
    "if (!res.ok) {",
    "  const { code, request_id } = result.error;",
    "  throw new Error(`${code} (${request_id})`);",
    "}",
    "",
    "console.log(result.data);"
  );
  return lines.join("\n");
}

function pythonCode(request: RelayRequest, generated: string): string {
  // requests writes the Content-Type of a json= body itself.
  const headers = headerLines(
    request,
    generated,
    'os.environ["API_KEY"]',
    "str(uuid.uuid4())",
    "        "
  ).filter((line) => !line.includes('"Content-Type"'));
  const setup: string[] = [];
  const args = [`    ${JSON.stringify(request.url)},`];
  if (headers.length) args.push("    headers={", ...headers, "    },");
  if (request.body !== undefined) {
    setup.push(`payload = ${python(JSON.parse(request.body))}`, "");
    args.push("    json=payload,");
  }
  if (request.form) {
    const { fields, file } = request.form;
    setup.push(
      ...(file.url
        ? [
            `response = requests.get(${JSON.stringify(file.url)}, timeout=30)`,
            "response.raise_for_status()",
            "audio = response.content",
          ]
        : [
            `with open(${JSON.stringify(file.name)}, "rb") as file:`,
            "    audio = file.read()",
          ]),
      `fields = ${python(Object.fromEntries(fields))}`,
      ""
    );
    args.push(
      `    files={${JSON.stringify(file.field)}: (${JSON.stringify(file.name)}, audio)},`,
      "    data=fields,"
    );
  }
  args.push(
    `    timeout=${request.method === "POST" ? POST_TIMEOUT_SECONDS : GET_TIMEOUT_SECONDS},`
  );
  const usesUuid = headers.some((line) => line.includes("uuid.uuid4()"));
  return [
    ...(request.endpoint.auth === "key" ? ["import os"] : []),
    ...(usesUuid ? ["import uuid"] : []),
    ...(request.endpoint.auth === "key" || usesUuid ? [""] : []),
    "import requests",
    "",
    ...setup,
    `res = requests.${request.method.toLowerCase()}(`,
    ...args,
    ")",
    "",
    "result = res.json()",
    "if not res.ok:",
    '    error = result["error"]',
    `    raise RuntimeError(f"{error['code']} ({error['request_id']})")`,
    "",
    'print(result["data"])',
  ].join("\n");
}

/**
 * The request as code to copy, with the key as a variable. `generated` is the
 * UUID the Console filled in for an empty Idempotency-Key.
 */
export function requestCode(
  language: CodeLanguage,
  request: RelayRequest,
  generated: string
): string {
  if (language === "node") return nodeCode(request, generated);
  if (language === "python") return pythonCode(request, generated);
  return relayCurl(request);
}
