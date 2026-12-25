# The Console teaches and calls `/v2`

- Status: Proposed
- Date: 2026-12-26
- Related: [ADR-0022](0022-gate-aihub-integration-on-pinned-openapi.md), [ADR-0027](0027-console-preview-data-for-unpinned-endpoints.md), aihub-be ADR-0127 and ADR-0138

## Context

AIHUB stops answering `/v1` on 2027-11-02. The Console's Playground and Sample
requests still graded through `/v1`, so a customer who copied them would build
an integration that stops. The Bài tập page listed internal routes that no API
key can call, although `/v2` already publishes exercise endpoints.

## Decision

- Every endpoint in `data/console-catalog.ts` and every Sample request is on
  `/v2`. The Bài tập page can run its three endpoints.
- The `/v2` document is pinned beside `/v1`, at the same AIHUB commit, as
  `data/aihub-contract/openapi-v2.json`. `npm run check:aihub-contract` compares
  its bytes with the source, and unit tests check each catalog path, required
  parameter and sample body against it.
- `/v2` grades Speaking from an uploaded file only; it has no counterpart to
  `/v1`'s `grading-json`. The Playground relay downloads EduAI's Published
  sample answer from a constant URL and uploads it. The browser never supplies
  a file or a URL. Copied commands download the same file first. A holder's own
  recording is sent from their shell, not from the Playground.
- The relay waits 130 seconds instead of 90, because AIHUB allows a `/v2`
  Writing grade 125 seconds. The proxy in front of Customer Web must allow at
  least as long for `/app/api/playground/request`; its configuration is not in
  this repository.

## Not changed

- The public API reference and `/docs`, and the public demos, still use `/v1`.
  They read the `/v1` contract and need their own change before the sunset.
- Usage rows count `/v1` and `/v2` paths, because customers may call either.
