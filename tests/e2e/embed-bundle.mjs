// Serves the built wispace-micro bundle the way AIHUB does (aihub-be ADR-0254
// decisions 26-29), so the browser test drives the real iframe through the
// BFF proxy instead of a stand-in document.
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(
  new URL("../../embed/writing-micro/", import.meta.url)
);
const bundleDir = join(
  root,
  readFileSync(join(root, "VERSION"), "utf8").trim()
);
const EMBED_ID = "embed-e2e";
const PARENT_ORIGIN = "http://127.0.0.1:3100";
const PREFIX = "/embed/writing-micro/v1/";
const CONTENT_TYPES = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

/** Answers an embed request; false leaves any other path to the caller. */
export function serveEmbed(requestUrl, response) {
  if (!requestUrl.pathname.startsWith(PREFIX)) return false;
  const name = requestUrl.pathname.slice(PREFIX.length);
  const deny = () => {
    response.writeHead(404, {
      "Content-Security-Policy": "frame-ancestors 'none'",
    });
    response.end();
    return true;
  };
  if (name === "") {
    if (
      requestUrl.searchParams.get("e") !== EMBED_ID ||
      requestUrl.searchParams.get("parent") !== PARENT_ORIGIN
    )
      return deny();
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; frame-ancestors ${PARENT_ORIGIN}; base-uri 'none'; form-action 'none'`,
      "Cache-Control": "no-store",
    });
    response.end(readFileSync(join(bundleDir, "index.html")));
    return true;
  }
  let body;
  try {
    body = readFileSync(join(bundleDir, name));
  } catch {
    return deny();
  }
  response.writeHead(200, {
    "Content-Type": CONTENT_TYPES[extname(name)] ?? "application/octet-stream",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  response.end(body);
  return true;
}
