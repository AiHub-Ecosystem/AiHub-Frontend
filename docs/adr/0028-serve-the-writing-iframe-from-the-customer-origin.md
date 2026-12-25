# Serve the Writing iframe from the customer origin, and open Long Writing standalone

- Status: Proposed
- Date: 2026-12-25
- Issue: [#147](https://github.com/AiHub-Ecosystem/AiHub-Frontend/issues/147)
- Amends: [ADR-0027](0027-writing-practice-bff-session-and-relay.md)
- Related: aihub-be ADR-0254 (decisions 26–32), aihub-be#2503

## Context

The Writing practice demo framed the bundle straight from the AIHUB host, so a
learner's browser contacted AIHUB. Issue #147 requires every browser request to
stay on the customer origin, for all Writing exercise types. It also adds Long
Writing, which has no practice session or exercise index.

## Decision

**Proxy.** `/app/embed/{environment}/writing-micro/v1/…` relays the entry and the
bundle files from the pinned AIHUB host of that environment. The embed id is
server configuration (`AIHUB_SANDBOX_WRITING_EMBED_ID`,
`AIHUB_PRODUCTION_WRITING_EMBED_ID`), because AIHUB issues one per Organization
and environment. The entry is served only when `parent` is this site's own
origin. AIHUB's `Content-Security-Policy` passes through unchanged. The site-wide
`X-Frame-Options` and `frame-ancestors 'none'` headers exclude this path only,
since a header set in `next.config.ts` would replace the route's own.

The entry is requested as `…/v1/index.html`: Next.js redirects a trailing slash
away, and the relative asset paths would then resolve one level too high.

**Images.** The iframe's policy loads images from its own origin only, so the BFF
relays question images. It fetches them only from the published chart host. An
`<img>` cannot send the demo headers, so the HttpOnly session cookie selects the
image, and only for the exercise that session holds.

**Standalone `init`.** Within protocol version 1, a `long_writing` exercise uses
`{ variant: "standalone", exercise_id, meta, exercise, attempts }`. `attempts` is
the newest 100 stored attempts, as `attempt_id`, `status`, `aggregate` and
`server_receipt_time`; stored answers are left out. `attempt.submit.result` also
carries `server_receipt_time`. The session form of `init` is unchanged.

**Projection.** The BFF passes listed fields only. Sample answers, rubrics,
explanations and any field AIHUB adds later stay on the server.

**Keys.** An unfinished Long Writing create keeps its key; once stored, creating
again is a new exercise. The iframe reuses a grade or attempt key only to repeat
the same action after a retryable error. A transport failure between the BFF and
AIHUB is now retryable, because AIHUB may have completed the work.

## Consequences

- **The iframe is no longer isolated from the page.** ADR-0027 relied on the
  frame being cross-origin. Served from this origin with `allow-same-origin`, the
  bundle can reach the page's DOM, including the API key a demo visitor typed.
  The bundle must therefore be trusted like the site's own scripts. AIHUB's
  policy (`script-src 'self'`, `connect-src 'none'`) still limits what it loads
  and sends. A customer who wants isolation can proxy it on a separate subdomain.
- An operator must register the site's origin and set the embed ids before the
  iframe appears.
- The browser and CDN caches keep bundle files for a year, so from bundle 1.1.0
  every asset path contains the bundle version.
- Exercise state still lives in the BFF process (ADR-0027). After a restart or in
  another browser, a learner reopens by exercise ID with the same Declared User ID.
