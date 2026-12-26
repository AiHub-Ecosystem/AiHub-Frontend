# Legal Acceptance versions

The Customer Web reads `AIHUB_TERMS_VERSION` and
`AIHUB_PRIVACY_POLICY_VERSION` from the server process when signup and
Organization creation requests arrive. Set both to the same values configured
for the matching aihub-be environment. These are public document identifiers,
not secrets; keep them out of `NEXT_PUBLIC_*` variables and build arguments.

Development and test use `2026-01-01-dev` when either variable is omitted.
Production has no fallback: if a value is missing or does not match
`^[A-Za-z0-9._-]{1,64}$`, the current-version BFF returns 503 and signup or
Organization creation cannot submit an acceptance.

The runtime Compose environment for each Customer Web service must pass both
variables. Update Production and Sandbox values with the corresponding backend
release so the UI and API agree on the document versions. Existing organization
creation attempts retain the version in their idempotency payload when retried.
