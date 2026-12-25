# Keep the Writing practice session and idempotency keys on the BFF

- Status: Accepted; the iframe origin is amended by [ADR-0028](0028-serve-the-writing-iframe-from-the-customer-origin.md)
- Date: 2026-12-18
- Issue: [#136](https://github.com/AiHub-Ecosystem/AiHub-Frontend/issues/136)
- Related: [ADR-0017](0017-sandbox-backed-scoring-demo.md), [ADR-0018](0018-explicit-demo-environments-and-safe-exports.md), [ADR-0026](0026-bff-request-correlation.md), aihub-be ADR-0254

## Context

The Writing practice demo hosts the `wispace-micro` iframe and relays its
messages to AIHUB. ADR-0254 decision 32 assigns the customer backend the
caller session UUID, every create key, and the grade and attempt keys the
iframe creates, and requires a pending operation to be persisted before it is
dispatched so a reload can replay it. The iframe holds no durable state
because browsers partition or block third-party iframe storage.

## Decision

The BFF, not the browser, owns the session. On the first practice request it
creates a UUIDv4 session ID and a random token, keeps both in a server-side
map, and sets the token as an HttpOnly, Secure, SameSite=Strict cookie scoped
to `/app`. The browser never sees the session ID and cannot choose it; a
request naming another session is simply not routed to one.

Each idempotent operation is reserved in that session under a slot before the
AIHUB call, with the key it was sent with, and its stored result after. A
replay (automatic for the create, on demand after a reload for anything else)
resends the same key, so AIHUB's own idempotency returns the stored answer and
spends no extra quota. `WRITING_SESSION_CONFLICT` and `IDEMPOTENCY_CONFLICT`
are never retried automatically, whatever their `retryable` flag says.

The Declared User ID is not a credential, so it persists in
`sessionStorage` and survives a reload. The session cookie is per browser,
not per tab, and a duplicated tab copies `sessionStorage`, so two tabs of one
browser share one learner identity and one server session; that is accepted
for the demo, since it is the same learner, and a separate browser or a
cleared storage gets a new session. The API key stays memory-only per
ADR-0018, so a visitor re-enters it after a reload before the recovery
request can run.

The iframe is sandboxed with `allow-scripts allow-same-origin`. Without the
latter its origin is opaque, so its `event.origin` is `"null"` and the parent's
exact-origin check could never accept it. It remains cross-origin and cannot
reach the parent's DOM.

## Consequences

- The session map is per server process. One instance is enough for the demo;
  a restart loses sessions, and a multi-instance deployment must move it to
  Postgres. The store module says so. Sessions also expire after 30 idle
  minutes and are capped, and a cookie resumes a session only for the same
  Declared User ID that created it.
- A reload recovers the exercise and pending work only while the BFF process
  and the cookie survive, which is the demo visit.
- The browser test serves the built bundle from a local origin and answers the
  AIHUB calls in the E2E mock, so it exercises the real iframe and relay
  without a Sandbox key.
- The attempt-history GET (`GET /v2/ielts/writing/practice-exercises/
{exercise_id}/attempts`) is not on aihub-be `main` yet; it lives in the
  unmerged #2415 branch. Until it ships, the BFF treats its 404 as an empty
  history, so a reopen still sends `init` and the learner just sees no past
  attempts.
