# Writing practice micro-embed (`wispace-micro` v1)

Framework-free TypeScript bundle served by AIHUB at
`/embed/writing-micro/v1/` and embedded by a customer host page. Contract:
aihub-be ADR-0254 decisions 11, 12 and 26–31.

## Build

```sh
npm run build:embed
```

`VERSION` holds the bundle semver (currently `1.0.0`). The script runs `tsc`
with `tsconfig.json`, fails if the entry document has inline scripts, styles or
event attributes, or if emitted modules import anything but relative paths,
then writes `embed/writing-micro/<version>/`. That directory is generated and
git-ignored; `dist/` is only the intermediate `tsc` output.

The entry document runs under AIHUB's CSP for this route:
`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;
connect-src 'none'; frame-ancestors <parent>; base-uri 'none'; form-action
'none'`. Every asset path is relative so a partner reverse proxy can serve it.

## Protocol

Envelope: `{ protocol: "wispace-micro", version: 1, type, message_id,
correlation_id?, revision, payload }`.

- Sent: `ready`, `grade.request`, `attempt.submit.request`, `resize`, and
  `error` only to answer an unsupported `version`.
- Handled: `init`, `grade.result`, `attempt.submit.result`, `error`
  (`code`, `retryable`, `retry_after_ms`).

The iframe reads `parent` from its own URL and uses it as the exact
`event.origin` check and the explicit `targetOrigin` of every message, `ready`
included; it also requires `event.source === window.parent`. Messages for an
older `revision` are dropped, as are invalid, over-256-KiB and unknown-type
messages. Results match requests through `correlation_id`. A grade or submit
carries a fresh UUID `idempotency_key`; nothing is stored durably.

Answers follow ADR-0254 decision 11: `"A"`–`"D"` letters, letter sets, exact
option text, one string per `gap_filling` question, UTF-16 `{ start, end }`
annotation spans, and reorder letters by option position (continuing past `D`).

Within version 1, message types are only added. A breaking change moves to
`version: 2`, with both supported during migration.

## Tests

```sh
npx vitest run tests/unit/writing-micro-vectors.test.ts tests/unit/writing-micro-protocol.test.ts
npx playwright test tests/e2e/writing-micro-embed.spec.ts
```

The unit suite runs answer validation and the local scoring display against
`fixtures/practice-grading-vectors.v1.json`, a copy pinned by source commit in
`fixtures/SOURCE.md`. The browser test serves the built bundle from a local
static origin, embeds it in an allowlisted parent page, and shows that messages
from another origin or another window are ignored.

## Publishing a version

A bundle version is immutable once published.

1. Bump `VERSION`, run `npm run build:embed`, run the tests above, and commit
   `VERSION` together with any source change.
2. Upload the built directory to the AIHUB SeaweedFS embed path, keeping the
   version segment: `embed/writing-micro/<version>/`. AIHUB serves
   `/embed/writing-micro/v1/` from a bundle version pinned in its runtime
   configuration; the URL version is the protocol version, not the bundle
   version.
3. Upload a new version alongside the old one, then repin runtime configuration
   to it. Never overwrite a published directory.

**Rollback.** Repin the runtime configuration to the previous bundle version
and restart/reload the serving process; no rebuild and no re-upload is needed.
The previous directory stays on SeaweedFS. Bundle rollback never changes the
protocol version: every bundle in rotation speaks `version: 1`.

## Not in this bundle

The parent page, the BFF, session/key persistence, the embed origin allowlist,
and serving `/embed/writing-micro/v1/` belong to aihub-be and Customer Web.
The iframe holds no credential and makes no network calls.
