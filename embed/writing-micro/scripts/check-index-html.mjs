/**
 * The entry document is small and fixed, so an exact copy is a better guard
 * than a denylist: any inline script, style, event attribute or foreign tag
 * fails the build even when it is spelled in a way a regex would miss.
 * Update this copy together with `src/index.html`.
 */
const expected = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Writing practice</title>
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <main id="app"><p>Waiting for the practice item…</p></main>
    <div id="notice" role="status" hidden></div>
    <section id="history" aria-label="Attempt history" hidden></section>
    <script type="module" src="./main.js"></script>
  </body>
</html>
`;

export function assertIndexHtml(html) {
  const actual = html.trimEnd();
  const wanted = expected.trimEnd();
  if (actual === wanted) {
    return;
  }
  const actualLines = actual.split("\n");
  const wantedLines = wanted.split("\n");
  const count = Math.max(actualLines.length, wantedLines.length);
  const differences = [];
  for (let line = 0; line < count; line += 1) {
    if (actualLines[line] !== wantedLines[line]) {
      differences.push(
        `line ${line + 1}\n  expected: ${(wantedLines[line] ?? "<missing>").trim()}\n  actual:   ${(actualLines[line] ?? "<missing>").trim()}`
      );
    }
  }
  throw new Error(
    `index.html must match the expected entry document in scripts/check-index-html.mjs\n${differences.join("\n")}`
  );
}
