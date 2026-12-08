// What the probe records for each request (INFRA-0005): presence and
// verdicts only, never a header, token, secret or claim value.

export const TAG = "polyphony-probe";

/** The record for one request, given the JWT verdict. */
export function recordFor(request, verdict) {
  const url = new URL(request.url);
  const h = request.headers;
  const clientId = h.get("cf-access-client-id");
  return {
    tag: TAG,
    path: url.pathname,
    // run.sh marks each step's requests with ?probe_step=<n> (digits only).
    step: /^[0-9]{1,2}$/.test(url.searchParams.get("probe_step") ?? "") ? Number(url.searchParams.get("probe_step")) : null,
    method: request.method,
    jwt: { present: verdict.present, verified: verdict.verified, reason: verdict.reason, kind: verdict.kind },
    // CAD-0010 keys on the client id: does the JWT's common_name equal the
    // client id that reached the Worker? (null when either is missing)
    common_name_equals_client_id: verdict.commonName && clientId ? verdict.commonName === clientId : null,
    headers: {
      cf_access_client_id: clientId !== null,
      cf_access_client_secret: h.get("cf-access-client-secret") !== null,
      authorization: h.get("authorization") !== null,
      cf_authorization_cookie: /(?:^|;\s*)CF_Authorization=/.test(h.get("cookie") ?? ""),
    },
  };
}
