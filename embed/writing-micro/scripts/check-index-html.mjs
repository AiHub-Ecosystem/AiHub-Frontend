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
    <p id="notice" role="status" hidden></p>
    <script type="module" src="./main.js"></script>
  </body>
</html>
`;

export function assertIndexHtml(html) {
  if (html.trimEnd() !== expected.trimEnd()) {
    throw new Error(
      "index.html must match the expected entry document in scripts/check-index-html.mjs"
    );
  }
}
