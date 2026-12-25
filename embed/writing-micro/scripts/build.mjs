// Builds embed/writing-micro/<version>/ from VERSION, then proves the
// output is self-contained: relative imports only, no inline script/style.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { assertIndexHtml } from "./check-index-html.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const version = readFileSync(join(root, "VERSION"), "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`VERSION must be semver, got ${version}`);
}
const outDir = join(root, version);
// AIHUB serves bundle files as immutable under a URL that names only the
// protocol version, so a repinned bundle would keep running from the browser
// or edge cache. Its own version in every asset path makes each one unique.
const assetDir = join(outDir, version);

execFileSync(
  process.execPath,
  [
    join(root, "..", "..", "node_modules", "typescript", "bin", "tsc"),
    "-p",
    join(root, "tsconfig.json"),
  ],
  { cwd: root, stdio: "inherit" }
);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(assetDir, { recursive: true });
cpSync(join(root, "dist"), assetDir, { recursive: true });
copyFileSync(join(root, "src", "style.css"), join(assetDir, "style.css"));

const html = readFileSync(join(root, "src", "index.html"), "utf8");
assertIndexHtml(html);
writeFileSync(
  join(outDir, "index.html"),
  html
    .replace('href="./style.css"', `href="./${version}/style.css"`)
    .replace('src="./main.js"', `src="./${version}/main.js"`)
);
for (const file of readdirSync(assetDir)) {
  if (!file.endsWith(".js")) continue;
  const source = readFileSync(join(assetDir, file), "utf8");
  if (/(from|import)\s*["'](?!\.\/|\.\.\/)/.test(source)) {
    throw new Error(`${file} has a non-relative import`);
  }
}
console.log(`built embed/writing-micro/${version}/`);
