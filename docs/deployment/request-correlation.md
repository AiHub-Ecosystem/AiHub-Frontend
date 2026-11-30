# Customer Web request correlation

[ADR-0026](../adr/0026-bff-request-correlation.md) defines the BFF mapping from
an AIHUB-generated request ID to the visitor address observed at Customer Web
ingress. The source implementation writes one JSON event to server stdout per
AIHUB HTTP attempt. Host retention and controlled ingress verification
completed on 2026-11-30. The dated evidence is recorded below.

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

## Deployed host configuration

The frontend Compose service uses the logging block in
`ops/logs/customer-web.compose.yml`. Apply that block to `frontend.logging` in
the externally managed `$VPS_COMPOSE_FILE`, preserving its other settings.
Future Customer Web deployments use that same Compose file.

Install `ops/logs/customer-web-rsyslog.conf` as
`/etc/rsyslog.d/31-aihub-customer-web-logs.conf` and
`ops/logs/customer-web.logrotate` as
`/etc/logrotate.d/aihub-customer-web`, both root-owned mode `0644`. The existing
AIHUB host receiver loads `imtcp`. Validate the combined configuration with
`rsyslogd -N1` and the rotation policy with
`logrotate --debug /etc/logrotate.d/aihub-customer-web` before restarting
rsyslog or recreating the frontend service.

The dedicated receiver binds `127.0.0.1:1515`, accepts only the
`aihub-customer-web` tag and writes message payloads to
`/var/log/aihub-customer-web.log`. Its ruleset stops processing there. The file
is `syslog:adm`, mode `0640`. Root, host `adm` operators and Docker-capable
operators have effective access. The frontend uses a bounded 16 MiB
non-blocking buffer and `cache-disabled=true`. Its logs are read from the
host file. Messages can be lost when the receiver or buffer is unavailable.

Rotation runs daily through the active host `logrotate.timer`, including
empty active files, with `maxsize 10M`, `maxage 28` and `rotate 2`. The receiver
also rolls the active file at 10 MiB. Two rotated generations can expire data
earlier than the 30-day maximum. Active and rotated files use the same
restricted permissions. Preserve existing container logs in this managed sink
before replacing a legacy `json-file` container, then verify its old container
and Docker log files were removed.

Customer Web is outside Alloy's explicit application and Nginx file targets.
Adding a central copy requires a separate collector and retention change.
Any snapshot or export containing this sink needs the same maximum age and
operator access. Record provider-managed snapshot coverage separately from
the host configuration.

## Look up a request

Start with the exact AIHUB-generated request ID and the environment, deployment
and UTC time window. Use authorized access to the recorded Customer Web sink.
For a plain JSONL export already permitted by that sink's access policy, filter
by the parsed field rather than a timestamp or a shared egress address.

```sh
python3 - "$AIHUB_REQUEST_ID" "$AUTHORIZED_CUSTOMER_WEB_JSONL" <<'PY'
import gzip
import json
import sys

for path in sys.argv[2:]:
    read = gzip.open if path.endswith(".gz") else open
    with read(path, "rt", encoding="utf-8", errors="replace") as stream:
        for line in stream:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if isinstance(event, dict) and event.get("event") == "aihub_request" and event.get("aihub_request_id") == sys.argv[1]:
                print(json.dumps(event))
PY
```

The streaming parser skips non-JSON framework startup messages and supports
gzip archives through Python's standard library. For the deployed active and
rotated files, replace the export argument with
`/var/log/aihub-customer-web.log*` through an authorized operator session.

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

## Deployment evidence on 2026-11-30

The controlled requests used Customer Web source
`1fc3b40ced5149ef76c2c8a796b37c73e5fadfa4`, image
`sha256:2945c5dec95aa9d6a8b588380bbff4154b151b753ae5a6523eae651858d92e80`
and container `2a3208e9f25c`. The logging migration retained that application
image and the landing image. Its final cutover preserved the previous
container output in the restricted sink and removed the legacy container.

An operator-controlled client on the separate monitoring host established its
IPv4 egress through two independent HTTPS echoes. A pre-probe TLS socket from
the BFF established its source address toward AIHUB. Raw addresses remained
in process. The following requests crossed the public Customer Web TLS
ingress with spoofed `X-Real-IP`, `X-Forwarded-For`,
`X-AIHUB-End-User-IP`, `X-Request-Id` and `X-BFF-Request-Id` headers.

| UTC time      | Controlled flow                                           | AIHUB request ID                 | Result                                    |
| ------------- | --------------------------------------------------------- | -------------------------------- | ----------------------------------------- |
| 13:12:10.765Z | Production password login for a nonexistent test identity | `req_01M8P9B58BM3ETZYYZ3TPB6XX0` | Upstream `401`, BFF invalid-login `303`   |
| 13:12:15.839Z | Sandbox public Speaking question catalog                  | `req_01M8P9BANFZ059T6X6XE7K2BT2` | `200`                                     |
| 13:12:19.643Z | Same catalog requested again                              | `req_01M8P9BEDFBJGBQNK25J7F6PA3` | `200`, separate BFF and AIHUB request IDs |

Each exact AIHUB ID retrieved one BFF mapping, one application completion and
one AIHUB Nginx record. The BFF visitor matched the independently observed
client egress. Application and Nginx caller addresses matched the BFF socket
source. The login completion reported `customer_web_bff`, expected route,
status and request length. The catalog completions reported `nginx`.
Server-generated BFF UUIDs and upstream IDs differed from caller-supplied
values. Direct access to public port 3000 failed from the external client.
The login used a synthetic nonexistent identity on Production. The catalog
requests used Sandbox. The probes created no account or grading request.

The host accepted the receiver and logrotate configurations. An isolated
synthetic test using the deployed rotation policy removed a 31-day-old archive
with an empty active file, retained fresh records through rotation and bounded
the rotated generation count. The active timer and log permissions were
checked. The operator could read the file and an unprivileged read was denied.
The frontend inspection confirmed syslog with its disk cache disabled.
Alloy's explicit targets excluded the Customer Web sink.

Live probes covered the routes above and separate incoming resubmissions.
Exchange fallback and protected-call retry grouping retain the unit-test
evidence from the successful implementation workflow. Provider-managed
snapshots require confirmation outside this SSH-level inspection.
