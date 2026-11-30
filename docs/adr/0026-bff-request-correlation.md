# BFF request correlation for visitor investigations

- Status: Accepted, deployment verified on 2026-11-30
- Date: 2026-11-30
- Related: [AIHUB evaluation #2088](https://github.com/AiHub-Ecosystem/aihub-be/issues/2088), [ADR-0016](0016-aihub-owned-web-sessions.md)

## Context

AIHUB returns its own request ID in `X-Request-Id`. Customer Web previously
discarded that header on several BFF paths, including password sign-in. An
operator could find the AIHUB caller address but lacked a recorded link to the
visitor observed at Customer Web ingress.

## Decision

Record one structured `aihub_request` event for each AIHUB HTTP attempt through
the BFF's shared fetch function. Include the returned AIHUB request ID, a
server-generated BFF request ID, ingress-observed visitor IP, event time,
upstream origin, status and evidence availability. Retain each retry and
exchange as a separate event. Group attempts made with the same incoming
request headers under one BFF request ID. Browser retries arrive as separate
BFF requests.

Record the visitor address directly in the same event so an AIHUB request ID
can retrieve the BFF's visitor evidence. Use only `X-Real-IP` under ADR-0016's
trusted ingress contract. Validate its IP syntax and preserve its full
precision. Missing or malformed values produce explicit unavailable evidence.
An address identifies an observation point and can be shared by NAT, VPN or
proxy clients. Validate AIHUB request IDs against its prefixed ULID format.

The event's field allowlist excludes credentials, cookies, request/response
bodies, URL paths, query values and raw error messages. Logging reads only the
upstream request-ID header and status. It preserves the response body, existing
timeouts, cancellation and errors. Log-sink failure can lose evidence while the
request continues.

## Data handling and release

The mapping contains personal data and is available only to authorized
operators for incident investigation. Every retained copy has a maximum age
of 30 days with size limits permitted to expire evidence sooner. Deployment
must establish the source sink, operator permissions, age and size limits,
export cleanup and deletion verification before serving real visitor traffic
with this logger. Docker size-only rotation does not enforce maximum age.

This source change supplies the BFF event. The VPS Compose definition is
managed outside this repository. Deployment must configure and verify its
retention separately. Any central collector change needs its own explicit
source selection and access/retention configuration. Backend ADR-0190's
existing AIHUB-only collection boundary remains applicable to its pipeline.

The 2026-11-30 deployment uses a dedicated loopback rsyslog receiver and
`/var/log/aihub-customer-web.log`, readable by root and host `adm` operators.
Docker's disk cache is disabled. Daily rotation, including empty files,
combines a 28-day archive age limit with two rotated generations and size
bounds. The versioned configuration and sanitized deployment evidence are in
the operator procedure. Customer Web remains outside the existing Alloy
sources.

## Operational consequences

Auth, authenticated Console/API-reference calls and AIHUB-backed demos share
the recorder. Customer assertion endpoints and academic-service calls keep
their existing transport behavior. A session cache hit emits no exchange
event. Concurrent requests sharing an in-flight session exchange record that
exchange against the request that actually initiated it.

The [operator procedure](../deployment/request-correlation.md) distinguishes
unavailable IDs, missing visitor evidence and expired or inaccessible logs.
Rollout requires a controlled ingress test that demonstrates spoofed headers
are overwritten and each returned AIHUB ID retrieves its expected visitor
evidence.
