# Sandbox BFF runtime

Issues [#143](https://github.com/AiHub-Ecosystem/AiHub-Frontend/issues/143) and
[#159](https://github.com/AiHub-Ecosystem/AiHub-Frontend/issues/159). The
Sandbox Customer Web must sign in to the Sandbox AIHUB with the Sandbox Web
Session client secret, not the Production one. aihub-be ADR-0273 (amending
ADR-0244 decision 6) makes `secret/aihub/sandbox/web-session` a different value
from `secret/aihub/production/web-session`.

## Runtime configuration

The BFF reads `AIHUB_WEB_SESSION_CLIENT_SECRET` from the process environment at
request time: `lib/auth-session.ts` (Web Session routes), `lib/demo-gateway.ts`
(demo requests) and `lib/dpop-challenge.ts` (DPoP challenge key). The value is
server-only: it is not a `NEXT_PUBLIC_*` variable, is not a Docker build arg,
and is never copied into the image. One image therefore serves both tiers; only
the runtime environment differs.

For demo requests, the selected tier whose pinned host matches the origin of
`AIHUB_BASE_URL` uses `AIHUB_WEB_SESSION_CLIENT_SECRET`. A request to the other
tier uses `AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET` or
`AIHUB_PRODUCTION_WEB_SESSION_CLIENT_SECRET`, according to the selected tier.
Set the Sandbox variable on the Production Customer Web service. Do not set a
Sandbox or Production tier value to the other tier's credential.

## External configuration (not in this repository)

The VPS Compose file is supplied as the `VPS_COMPOSE_FILE` environment secret,
so it cannot be changed here. The operator-side change is:

- Keep the Production `frontend` service and its existing secret value
  unchanged.
- Add `AIHUB_SANDBOX_WEB_SESSION_CLIENT_SECRET` to the Production `frontend`
  service, sourced from the Sandbox Web Session client secret. When the Sandbox
  value rotates, update this Production service variable in the same change.
- Add a `frontend-sandbox` service that runs the same `aihub-frontend` image
  with its own environment, its own loopback port and the Sandbox nginx virtual
  host. Its `AIHUB_WEB_SESSION_CLIENT_SECRET` comes from its own host secret
  file, e.g. an `env_file` at
  `/srv/aihub/secrets/frontend-sandbox/web-session.env` with mode `0400`,
  containing only that assignment. Do not mount the Production file.
- Set `AIHUB_SANDBOX_BASE_URL=https://sandbox.aihubproduction.com` and keep
  `AIHUB_PRODUCTION_BASE_URL=https://api.aihubproduction.com`. The BFF fails on
  a missing host rather than falling back to the other tier
  (`lib/demo-gateway.ts`, ADR-0018).
- Set `AIHUB_BASE_URL` to the Sandbox AIHUB origin and `CUSTOMER_WEB_ORIGIN` to
  the Sandbox Customer Web origin (`CUSTOMER_WEB_SANDBOX_BASE_URL` in the AIHUB
  deployment values) on `frontend-sandbox`. The BFF rejects any other Origin.

`.github/workflows/deploy-service.yml` maps `aihub-frontend` to the `frontend`
service and validates that the service and image exist in Compose. Extra
Compose services, such as `frontend-sandbox`, are allowed; the Sandbox service
is updated by the operator in the cutover window, not by this workflow.

The secret value comes from the aihub-be operator who provisions
`secret/aihub/sandbox/web-session` (aihub-be#2375). It is at least 32 random
bytes of base64. It is never committed, put in a `NEXT_PUBLIC_*` variable,
logged, or pasted into an issue.

## Cutover and evidence

Deploy the aihub-be Vault change and the `frontend-sandbox` service in one
window. A failed cutover is repaired forward with a matching BFF/Vault pair;
the old shared value is not restored. Cross-site CSRF tokens derived from the
client secret become invalid for Sandbox (aihub-be ADR-0157), so affected
holders sign in again.

Record evidence without the secret:

- The two host files differ, without printing either value:
  `sudo -n cmp -s "$PRODUCTION_FILE" "$SANDBOX_FILE" && echo same || echo differ`
- Sandbox sign-in (password, verification, exchange) succeeds against
  `https://sandbox.aihubproduction.com`; the Sandbox refuses a request signed
  with the Production value with `401`; Production sign-in still succeeds.
- Probe statuses, AIHUB request IDs, timestamps, and deployment identifiers
  (image ID and source SHA) for both services.

## Status

Repository side: documentation only. The external `frontend-sandbox` Compose
service and host secret file are pending the cutover window; aihub-be#2375 is
`ready-for-human`.
