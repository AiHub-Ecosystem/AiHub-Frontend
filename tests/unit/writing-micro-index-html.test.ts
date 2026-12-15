import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { assertIndexHtml } from "../../embed/writing-micro/scripts/check-index-html.mjs";

const html = readFileSync(
  new URL("../../embed/writing-micro/src/index.html", import.meta.url),
  "utf8"
);

describe("entry document guard", () => {
  it("accepts the shipped index.html", () => {
    expect(() => assertIndexHtml(html)).not.toThrow();
  });

  it.each([
    [
      "a single-quoted inline handler",
      `<script type="module" src="./main.js"></script>`,
      `<script type='module' src='./main.js' onload='x()'></script>`,
    ],
    [
      "a script with src and an inline body",
      `<script type="module" src="./main.js"></script>`,
      `<script src="./main.js">evil()</script>`,
    ],
    [
      "an inline script",
      `<script type="module" src="./main.js"></script>`,
      `<script>evil()</script>`,
    ],
    [
      "an inline style attribute",
      `<main id="app">`,
      `<main id="app" style="color:red">`,
    ],
  ])("rejects %s", (_, from, to) => {
    expect(html).toContain(from);
    const changed = html.replace(from, to);
    expect(() => assertIndexHtml(changed)).toThrow();
    const changedLine = changed
      .split("\n")
      .find((line) => line.includes(to))!
      .trim();
    expect(() => assertIndexHtml(changed)).toThrow(
      new RegExp(`actual:   ${escapeRegExp(changedLine)}`)
    );
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
