# Writing practice micro-embed (`wispace-micro` v1)

Framework-free TypeScript bundle served by AIHUB at
`/embed/writing-micro/v1/` and embedded by a customer host page. Contract:
aihub-be ADR-0254 decisions 11, 12 and 26–31, and aihub-be ADR-0283 decisions
5–18 for session mode.

## Two modes

The bundle works in two modes, chosen by its own URL.

**Relay mode** (the default). `?e=<embed_id>&parent=<origin>`. AIHUB answers
`404` without `e`, so it belongs here too. The iframe holds no credential and
makes no network call; the customer's page carries every message, as ADR-0254
decision 30 describes. Its CSP keeps `connect-src 'none'`, so the browser
enforces that isolation.

**Session mode**. `?e=<embed_id>&parent=<origin>&mode=session#token=<token>`.
The iframe loads its exercise from AIHUB, submits the attempt and shows the
AIHUB-verified total, with no message relay in the host page. The host page is
one iframe tag.

- The token is read from the URL fragment and stays there: no
  `history.replaceState`, no storage, no logging, and never in a message, an
  error text or a request URL. It goes only in `Authorization: Bearer <token>`.
  Because the fragment stays in place, reloading the iframe reopens the
  exercise.
- Session mode is on exactly when the query carries `mode=session`. A missing
  or empty token shows a load error; it never falls back to the relay.
- Session mode opens objective, `short_writing` and `long_writing` exercises.
  Any other type says that this exercise cannot be opened here.
- "Grade answer" sends `POST ./session/grades` with a fresh
  `Idempotency-Key` per action; retrying the same unchanged answer after an
  unknown outcome reuses the key, while a changed answer gets a new one. It uses
  its own 25 s timeout (the backend `writing.practiceExercises.grades.create`
  20 s timeout plus a 5 s margin); other session calls keep their 15 s timeout.
  Score and feedback render under the question and stay after a submit. A grade
  in flight when the session expires follows submit's rule: a late success is
  still shown, while a failure shows the expired message.
- Attempt totals show `correct_count/total correct` for objective exercises,
  `Average score: <aggregate>` for writing exercises, or `Not fully graded yet`
  when `score` is `null`.
- When a question reports `has_image: true`, session mode fetches
  `GET ./session/questions/{question_no}/image` with the token in
  `Authorization` only, validates the `Content-Type` (`image/jpeg`, `image/png`
  or `image/webp`) and the 10 MiB size limit, and renders it as a `data:` URL
  with the question text as `alt`. Images load independently with a loading or
  unavailable placeholder so answering stays possible, and external
  `question_image` URLs are never loaded.
- Every response is validated before use; a malformed one is a failed request.
  A network failure, a timeout or an unreadable body has an unknown outcome and
  counts as retryable.
- `401` means the session is unknown, expired or stopped: the typed answers
  stay visible, grades and submits stop, and the learner is asked to reopen the
  exercise from the page it came from. Using the server clock from the load
  response's `Date` header (or the local clock if it is missing or invalid), the
  iframe warns the learner once about five minutes before `expires_at`
  (immediately if less remains), and at `expires_at` grades and submits stop
  while the typed answers stay visible. An unparseable `expires_at` only means
  no warning or timed stop.
- `429` says how long to wait, in minutes or hours when it is long. Quota
  exhaustion (`QUOTA_EXCEEDED`) and other refusals show a clear message and keep
  the typed answer.
- The host page still receives `resize`, and after a stored attempt receives
  `attempt.completed` with exactly `{ exercise_id, attempt_id }`. It does not
  receive `ready`, and it need not handle either. Every parent message,
  `init` and results included, is ignored.

## Build

```sh
npm run build:embed
```

The bundle semver is in `VERSION`. The script runs `tsc`
with `tsconfig.json`, fails on any difference from the expected entry document
(so inline scripts, styles, event attributes or foreign tags all fail), or if
emitted modules import anything but relative paths, then writes
`embed/writing-micro/<version>/`. That directory is generated and git-ignored;
`dist/` is only the intermediate `tsc` output.

`index.html` sits at the root of that directory and every other file in a
`<version>/` directory inside it. AIHUB serves the files as immutable under a URL
that names only the protocol version, so without the bundle version in the path a
browser or CDN could keep running the previous bundle after a repin.

The entry document runs under AIHUB's CSP for this route. Relay mode serves
`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;
connect-src 'none'; frame-ancestors <parent>; base-uri 'none'; form-action
'none'`. Session mode is the same policy with `connect-src 'self'`, so the
iframe may reach its own origin (ADR-0283 decision 16). Every asset path is
relative so a partner reverse proxy can serve it.

## Protocol

Envelope: `{ protocol: "wispace-micro", version: 1, type, message_id,
correlation_id?, revision, payload }`.

- Sent: `ready`, `grade.request`, `attempt.submit.request`, `resize`, and
  `error` only to answer an unsupported `version`. Session mode sends `resize`
  and `attempt.completed` (`exercise_id` and `attempt_id` only), never `ready`.
- Handled: `init`, `grade.result`, `attempt.submit.result`, `error`
  (`code`, `retryable`, `retry_after_ms`).

A practice-session `init` payload is `{ meta, exercise, planned_types }`. A
standalone Long Writing exercise, which has no session, uses
`{ variant: "standalone", exercise_id, meta, exercise, attempts }`: `attempts` is
newest first, each with `attempt_id`, `status`, `aggregate` and
`server_receipt_time`, and the iframe lists them and adds each stored submit.
`long_writing` is accepted only in this variant, and no other type may use it.
Bundles before 1.1.0 ignore it. Never send `sample_answer` or
`ai_grading_rubric`; the iframe does not need them.

The iframe reads `parent` from its own URL and uses it as the exact
`event.origin` check and the explicit `targetOrigin` of every message, `ready`
included; it also requires `event.source === window.parent`. Messages for an
older `revision` are dropped, as are invalid, over-256-KiB and unknown-type
messages. Results match requests through `correlation_id`. A grade or submit
carries a fresh UUID `idempotency_key`, except that repeating the same action
after an `error` with `retryable: true` reuses its key; nothing is stored durably.

Answers follow ADR-0254 decision 11: `"A"`–`"D"` letters, letter sets, exact
option text, one string per `gap_filling` question, UTF-16 `{ start, end }`
annotation spans, and reorder letters by option position (continuing past `D`).

`grade.result` carries the grader's `comment`. Its bold, italic and flat lists are
shown as such from bundle 1.1.1; anything else, HTML included, stays literal text.
From 1.1.2 it appears under its question and stays there after a submit.
From 1.3.1 the iframe renders the micro-exercise card layout, shows verified
attempt totals in the score ring banner (percentage for objective exercises,
out of 10 for Writing, or status only when unverified), keeps entered answers
read-only after a successful submit, and offers Retry to clear local answers
and feedback for a new attempt on the same exercise.

Within version 1, message types are only added. A breaking change moves to
`version: 2`, with both supported during migration.

## Tests

```sh
npx vitest run tests/unit/writing-micro-*.test.ts
npm run test:embed
```

The unit suite validates every answer vector in
`fixtures/practice-grading-vectors.v1.json`, a copy pinned by source commit in
`fixtures/SOURCE.md`, including malformed answers that the interface cannot
produce. Browser tests run each valid vector through the rendered controls,
check the submitted answer body, then deliver the vector's AIHUB-verified score
through the parent protocol and check the learner-visible result. The vectors'
server-computed expected scores are the authority; the iframe does not score.
The browser suite also serves the built bundle under the ADR-0254 CSP and
checks the parent-origin and source-window guards. `npm run test:embed` builds
and runs it; CI runs that script in the browser-tests job.

## Publishing a version

A bundle version is immutable once published.

1. Bump `VERSION`, run `npm run build:embed`, run the tests above, and commit
   `VERSION` together with any source change.
2. Upload the built directory to the AIHUB SeaweedFS embed path, keeping the
   version segment: `embed/writing-micro/<version>/`. AIHUB serves
   `/embed/writing-micro/v1/` from a bundle version pinned in its runtime
   configuration; the URL version is the protocol version, not the bundle
   version.
   Upload `index.html` with `Cache-Control: no-transform`. AIHUB reads the bundle
   through Cloudflare, which otherwise adds an analytics script to HTML files:
   the iframe's policy blocks it, and an object stored with a checksum then
   fails to load.
3. Upload a new version alongside the old one, then repin runtime configuration
   to it. Never overwrite a published directory.

**Rollback.** Repin the runtime configuration to the previous bundle version
and restart/reload the serving process; no rebuild and no re-upload is needed.
The previous directory stays on SeaweedFS. Bundle rollback never changes the
protocol version: every bundle in rotation speaks `version: 1`.

## Contract conflict: outbound `error`

ADR-0254 decision 31 lists `error` only as a parent→iframe message, while the
AiHub-Frontend#135 acceptance criteria also require the iframe to send it. The
bundle sends `error` only to answer a `version` other than 1, carrying the
unsupported message's `message_id` as `correlation_id`, `retryable: false`, and
`retry_after_ms: null`. This is additive within version 1 and should be raised
on aihub-be so the ADR names the direction.

## Not in this bundle

The parent page, the BFF, session/key persistence, the embed origin allowlist,
and serving `/embed/writing-micro/v1/` belong to aihub-be and Customer Web.
In relay mode the iframe holds no credential and makes no network calls. In
session mode it holds a short-lived embed token and calls only its own origin,
under the limits of ADR-0283 decisions 11, 12 and 15.
