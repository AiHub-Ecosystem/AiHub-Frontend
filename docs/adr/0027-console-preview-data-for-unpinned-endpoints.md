# Console preview data for AIHUB endpoints not yet in the pinned contract

- Status: Proposed
- Date: 2026-12-08
- Amended: 2026-12-25 (no invented usage or billing; webhooks and quality hidden)
- Related: [ADR-0022](0022-gate-aihub-integration-on-pinned-openapi.md), PRD v2 (G-27 usage and quota)

## Context

The developer journey needs Console pages for usage, billing, webhooks and
grading quality, and docs for asynchronous Writing grading. None of their
endpoints are in `data/aihub-contract/openapi.json`. ADR-0022 makes the pinned
contract the only basis for BFF calls to AIHUB, and the contract check
validates every `/v1/` mock response against it. The grader's `/v2/jobs`
contract exists only in the grader backend under construction.

## Decision

Until AIHUB publishes these endpoints and the pin is moved:

- The BFF serves fixed preview data from `data/console-preview.ts` and never
  calls an unpinned AIHUB path. Every response carries `source: "preview"` and
  `X-AIHUB-Data-Source: preview`; every page shows a "Preview data — backend
  endpoint not yet available" note.
- Each preview route still authorizes through the pinned
  `GET /v1/organizations/me/members`: non-members get 404; billing needs owner
  or admin; webhooks need owner or admin of an active Organization; mutations
  need an allowed Origin.
- The webhook test delivery is built and signed, never sent. Sending from the
  BFF to a customer-supplied URL would make it a request relay; deliveries
  belong to the grader. It is signed with the published test secret
  `whsec_preview_test_only` so customers can exercise their verifier.
- Bank details for VietQR top-ups are placeholders. The transfer memo
  (`AIHUB <ORGANIZATION ID> <REF>`, A–Z/0–9 only) is the real format proposal.
- The pinned contract and the E2E mock are unchanged: the mock gains no route
  for an endpoint the contract does not describe.

## Amendment, 2026-12-25

Customers read the sample numbers as their own, even with the label. So:

- Usage and billing return `source: "unavailable"` with `data: null` and
  `X-AIHUB-Data-Source: unavailable`. The pages show an empty state. They do
  not show `0`: AIHUB counts requests, the Console just cannot read the count.
- The webhooks and quality pages answer 404 and are gone from the rail, search
  and Settings. Their components and BFF routes stay for when the endpoints
  exist. The top-up route also stays, but no page reaches it.
- No page states a Sandbox allowance figure (see ADR-0009).
- `/console/preview` is a public prototype, not a customer's Console, and keeps
  its sample numbers.

This replaces the parts of the Decision above that describe usage and billing
preview data.

## Proposed AIHUB endpoints

| Console page | Proposed endpoint                                                               | Shape used by the preview                            |
| ------------ | ------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Usage        | `GET /v1/organizations/{organization_id}/usage?from&to`                         | `OrganizationUsage` in `data/console-preview.ts`     |
| Billing      | `GET /v1/organizations/{organization_id}/billing`                               | `BillingOverview`                                    |
| Billing      | `POST /v1/organizations/{organization_id}/billing/top-ups` `{amount_vnd}` → 201 | `TopUpInstructions`                                  |
| Webhooks     | `GET/PUT /v1/organizations/{organization_id}/webhook-endpoint`                  | `WebhookEndpoint`; PUT returns `signing_secret` once |
| Webhooks     | `POST …/webhook-endpoint/signing-secret/rotate` → 201                           | `signing_secret` once + masked form                  |
| Webhooks     | `POST …/webhook-endpoint/test-deliveries`, `GET …/webhook-deliveries`           | `WebhookDelivery`                                    |
| Quality      | `GET /v2/quality/agreement`                                                     | `AgreementReport` in `lib/grader-contract.ts`        |
| Quality      | `GET /v2/jobs?needs_review=true&limit=50`                                       | `GradingJobSummary`                                  |

The grader's own `/v2/jobs/writing`, `/v2/jobs/{job_id}` and `/v2/overrides`
are documented publicly as Beta at `/docs/async-grading` and
`/product/async-grading`, with the same note.

## Consequences

- Moving a page off preview data: add the endpoint to the pinned contract,
  add its mock route (validated by the contract check), switch the BFF route
  from `previewJson` to `authenticatedAihubFetch`, and drop the badge when
  `source` is no longer `preview`.
- Webhook configuration saved in the preview is not persisted; a reload shows
  the preview endpoint again.
- Quota blocking (429 `QUOTA_EXCEEDED`) remains AIHUB's; the Console only
  warns from 80% of the plan limit (`lib/usage-quota.ts`).
