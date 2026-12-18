// Serves the built wispace-micro bundle at the origin the E2E app embeds.
// NEXT_PUBLIC_AIHUB_EMBED_BASE_URL points the demo page here, so the browser
// test drives the real iframe instead of a stand-in document.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(
  join(fileURLToPath(new URL(".", import.meta.url)), "..", ".."),
  "embed/writing-micro"
);
const version = readFileSync(join(root, "VERSION"), "utf8").trim();
const bundleDir = join(root, version);
const port = Number(process.env.EMBED_PORT ?? 3102);
const parentOrigin = `http://127.0.0.1:${process.env.APP_PORT ?? 3100}`;
const csp = `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; frame-ancestors ${parentOrigin}; base-uri 'none'; form-action 'none'`;
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

function prefix(request) {
  if (!request.url?.startsWith("/embed/writing-micro/v1")) return null;
  return (request.url.split("?")[0] ?? "").replace(
    /^\/embed\/writing-micro\/v1\/?/,
    ""
  );
}

const server = createServer((request, response) => {
  const name = prefix(request);
  const file = name === null ? "" : name === "" ? "index.html" : name;
  try {
    if (name === null) throw new Error("outside the embed");
    const body = readFileSync(join(bundleDir, file));
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
      "Content-Security-Policy": csp,
    });
    response.end(body);
  } catch {
    response.writeHead(404, {
      "Content-Security-Policy": "frame-ancestors 'none'",
    });
    response.end();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`embed server on http://127.0.0.1:${port}`);
});
