# Every account has a Sandbox Organization, served by Customer Web

- Status: Proposed
- Date: 2026-12-26
- Related: [ADR-0009](0009-customer-sandbox-environment.md), [ADR-0011](0011-console-creates-production-keys-only.md), [ADR-0018](0018-explicit-demo-environments-and-safe-exports.md), [ADR-0027](0027-console-preview-data-for-unpinned-endpoints.md)

## Context

The product requirements (FR-1.1, FR-2.1) give each account a Sandbox
Organization with one ready key and sample data, free and without a call limit.
Real Organizations create Production keys only. AIHUB has no such Organization:
its Sandbox is an Environment chosen by hostname, with a monthly allowance.

## Decision

- Customer Web adds one Organization, `org_sandbox`, at the top of every
  roster it returns. It is not stored in AIHUB, so it does not use up the
  Organization Creation Limit.
- Its id is never sent to AIHUB. The BFF answers its reads itself and refuses
  every change with `403 SANDBOX_READ_ONLY`.
- Inside it, the Playground returns fixed samples in the pinned `/v2` response
  shapes. No AIHUB call is made and no key is needed.
- The ready key is a label for the Playground. It has no raw value, because
  AIHUB would refuse it.
- The Console and its BFF create Production keys only. This replaces the
  Sandbox choice that ADR-0018 added to the create form. Sandbox keys that
  already exist keep working and can still be rotated and revoked.
- An account with one Organization of its own still lands on it after sign-in.

## Consequences

- A customer cannot call `sandbox.aihubproduction.com` from their own backend
  with the ready key. That needs AIHUB to issue a Sandbox Organization and key
  per account and to answer them with samples.
- The samples do not react to the submitted work, and required body fields are
  not checked. One field is read: `exercise_type` picks the matching sample
  exercise, so the Demo screens can show all seven types.
