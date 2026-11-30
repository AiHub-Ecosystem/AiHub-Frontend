# Customer Web request correlation

[ADR-0026](../adr/0026-bff-request-correlation.md) defines the BFF mapping from
an AIHUB-generated request ID to the visitor address observed at Customer Web
ingress. The source implementation writes one JSON event to server stdout per
AIHUB HTTP attempt. Deployment verification is pending.

## Event fields and personal data inventory

| Field                    | Meaning                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `event`                  | Fixed value `aihub_request`                                                                           |
| `timestamp`              | UTC time when the fetch returned headers or failed                                                    |
| `bff_request_id`         | Random UUID generated server-side for the incoming request's headers, or null without request context |
| `aihub_request_id`       | AIHUB's `X-Request-Id`, accepted only in `req_` plus 26-character ULID format, otherwise null         |
| `aihub_request_id_state` | `present`, `missing`, `invalid`, or `unavailable` after a transport error                             |
| `visitor_ip`             | Full-precision, syntactically valid ingress `X-Real-IP`, otherwise null                               |
| `visitor_ip_source`      | `ingress_x_real_ip`, `invalid`, or `unavailable`                                                      |
| `upstream_origin`        | Upstream scheme, hostname and port                                                                    |
| `status`                 | Upstream HTTP status, or null after a transport error                                                 |
| `outcome`                | `response` or `transport_error`                                                                       |

The visitor IP and linkable request identifiers are personal-data evidence.
Their purpose is operator incident investigation. The source is the Customer
Web BFF and its trusted ingress. Storage begins at server stdout and the
deployment's configured log sink. Record the actual sink, authorized operator
group and enforcement configuration in the release evidence. Maximum retention
is 30 days for source files, container caches, central copies, snapshots,
backups and investigation exports. Size limits may expire evidence earlier.
Credentials, bodies, URL paths, query values and raw exception messages are
excluded by the event's allowlist.

## Prepare deployment

1. Bind the BFF to loopback or a private network reachable only through trusted
   ingress. The immediate ingress must overwrite `X-Real-IP` with the visitor
   address it established. For the existing single-proxy topology, preserve
   `proxy_set_header X-Real-IP $remote_addr`. A further proxy/CDN requires its
   own verified real-IP trust configuration. IP syntax validation cannot
   establish who supplied a header.
2. Configure an operator-only log sink for Customer Web with explicit age and
   size limits. Verify expiry within 30 days for every copy, including active
   low-volume logs. Docker `max-size` and `max-file` settings provide size
   rotation only. The externally managed Compose configuration and any
   collector/snapshot policy need matching settings before rollout.
3. Record the deployed source revision and container/image identity alongside
   the sink and access policy. A shared BFF credential alone does not identify
   an instance. If logs enter a central store, retain source/deployment labels
   and verify its operator-only access and maximum age. AIHUB's existing Alloy
   source selection covers its backend logs. Adding Customer Web is a separate
   collector configuration change.

## Look up a request

Start with the exact AIHUB-generated request ID and the environment, deployment
and UTC time window. Use authorized access to the recorded Customer Web sink.
For a plain JSONL export already permitted by that sink's access policy, filter
by the parsed field rather than a timestamp or a shared egress address.

```sh
jq -c --arg id "$AIHUB_REQUEST_ID" \
  'select(.event == "aihub_request" and .aihub_request_id == $id)' \
  "$AUTHORIZED_CUSTOMER_WEB_JSONL"
```

Inspect `visitor_ip_source`, `visitor_ip`, upstream origin and status. The
address is what trusted Customer Web ingress observed and may represent shared
NAT/VPN/proxy egress. Compare IPs as addresses when matching other evidence so
equivalent IPv4-mapped IPv6 representations compare correctly.

Use `bff_request_id` to retrieve other upstream attempts made during the same
BFF request. Each session exchange, fallback exchange and protected-call retry
has its own event and AIHUB request ID. Browser resubmissions have new BFF IDs.
Cached sessions make no exchange request, and an in-flight shared exchange is
recorded against its initiating request only.

Treat `visitor_ip_source=unavailable` or `invalid` as unavailable visitor
evidence. A missing or malformed upstream header prevents lookup by that
upstream ID, and a transport failure may occur after AIHUB accepted a request
without returning its ID to the BFF. Missing records can also mean the release
predates this logger, a log was lost, retention expired, or access is
unavailable. Record the established reason and its uncertainty. A local
`docker logs` command is usable only when the configured logging driver
supports it. Customer assertion endpoints, academic-service calls and
arbitrary customers' backends need their own source evidence.

## Verify rollout

Run a controlled non-production login through the real ingress with an
independently known visitor address and backend egress. An intentionally
invalid test identity may exercise the 401 path. Verify that the resulting
AIHUB completion/Nginx ID finds the BFF event and the expected visitor address.
Send spoofed forwarding/request-ID headers and verify the ingress overwrite
and BFF-generated ID. Exercise the exchange fallback or authenticated retry
and verify all returned IDs remain searchable individually.

Verify operator permissions and expiry using the configured source sink and
every additional retained copy. Publish sanitized results with revisions,
topology, UTC times and request IDs. Keep real IPs and raw credential-bearing
traffic out of GitHub and remove temporary exports under their retention
policy.
