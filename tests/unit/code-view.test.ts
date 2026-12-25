import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CodeView,
  type CodeViewLanguage,
} from "@/components/console/code-view";

const render = (text: string, language: CodeViewLanguage) =>
  renderToStaticMarkup(createElement(CodeView, { text, language, label: "x" }));
const lines = (html: string) =>
  html
    .split('<span class="cx-code-line"')
    .slice(1)
    .map((line) =>
      line
        .replace(/^[^>]*>/u, "")
        .replace(/<[^>]+>/gu, "")
        .replaceAll("&quot;", '"')
        .replaceAll("&#x27;", "'")
    );

describe("CodeView", () => {
  it("shows every line unchanged", () => {
    const json = JSON.stringify({ a: 'say "hi": x', b: [1, null] }, null, 2);
    expect(lines(render(json, "json"))).toEqual(json.split("\n"));
    const curl = `curl 'https://a.test/x?limit=10' \\\n  --header 'X-API-Key: '"$API_KEY"`;
    expect(lines(render(curl, "curl"))).toEqual(curl.split("\n"));
  });

  it("tells keys, strings and literals apart", () => {
    const html = render('{"a": "b", "c": 1}', "json");
    expect(html).toContain('<span class="cx-tok-key">&quot;a&quot;</span>');
    expect(html).toContain('<span class="cx-tok-str">&quot;b&quot;</span>');
    expect(html).toContain('<span class="cx-tok-lit">1</span>');
    expect(render("  --header 'A: b'", "curl")).toContain(
      '<span class="cx-tok-key">--header</span>'
    );
  });
});
