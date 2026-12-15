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
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const version = readFileSync(join(root, "VERSION"), "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`VERSION must be semver, got ${version}`);
}
const outDir = join(root, version);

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
mkdirSync(outDir, { recursive: true });
cpSync(join(root, "dist"), outDir, { recursive: true });
copyFileSync(join(root, "src", "index.html"), join(outDir, "index.html"));
copyFileSync(join(root, "src", "style.css"), join(outDir, "style.css"));

const html = readFileSync(join(outDir, "index.html"), "utf8");
if (/<style|\sstyle=|[\s"]on[a-z]+\s*=|javascript:/i.test(html)) {
  throw new Error("index.html has inline script/style/event attributes");
}
if (/<script(?![^>]*\bsrc=)/i.test(html)) {
  throw new Error("index.html has an inline script without src");
}
for (const file of readdirSync(outDir)) {
  if (!file.endsWith(".js")) continue;
  const source = readFileSync(join(outDir, file), "utf8");
  if (/(from|import)\s*["'](?!\.\/|\.\.\/)/.test(source)) {
    throw new Error(`${file} has a non-relative import`);
  }
}
console.log(`built embed/writing-micro/${version}/`);
