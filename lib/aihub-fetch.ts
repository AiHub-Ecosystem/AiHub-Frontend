import { randomUUID } from "node:crypto";
import { isIP } from "node:net";

export type BffRequestHeaders = Pick<Headers, "get">;

const requestIds = new WeakMap<BffRequestHeaders, string>();
const AIHUB_REQUEST_ID = /^req_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Each upstream attempt records its returned ID without reading its body. */
export async function aihubFetch(
  requestHeaders: BffRequestHeaders | undefined,
  input: string | URL,
  init?: RequestInit
) {
  let bffRequestId = requestHeaders ? requestIds.get(requestHeaders) : null;
  if (requestHeaders && !bffRequestId) {
    bffRequestId = randomUUID();
    requestIds.set(requestHeaders, bffRequestId);
  }
  // ADR-0016 requires ingress to overwrite X-Real-IP and block direct access.
  const rawIp = requestHeaders?.get("x-real-ip");
  const visitorIp = rawIp && isIP(rawIp) !== 0 ? rawIp : null;

  function record(response: Response | null) {
    try {
      const rawRequestId = response?.headers.get("x-request-id");
      const aihubRequestId =
        rawRequestId && AIHUB_REQUEST_ID.test(rawRequestId)
          ? rawRequestId
          : null;
      console.info(
        JSON.stringify({
          event: "aihub_request",
          timestamp: new Date().toISOString(),
          bff_request_id: bffRequestId ?? null,
          aihub_request_id: aihubRequestId,
          aihub_request_id_state: aihubRequestId
            ? "present"
            : rawRequestId
              ? "invalid"
              : response
                ? "missing"
                : "unavailable",
          visitor_ip: visitorIp,
          visitor_ip_source: visitorIp
            ? "ingress_x_real_ip"
            : rawIp
              ? "invalid"
              : "unavailable",
          upstream_origin: new URL(input).origin,
          status: response?.status ?? null,
          outcome: response ? "response" : "transport_error",
        })
      );
    } catch {
      // An unavailable log sink must not change the upstream result.
    }
  }

  try {
    const response = await fetch(input, init);
    record(response);
    return response;
  } catch (error) {
    record(null);
    throw error;
  }
}
