// The capture store's Access check (INFRA-0007, D-280; security 1 and 2),
// the same pattern as Cadence's gate (CAD-0002): Access sits in front of
// staging, and the Worker still checks the Cf-Access-Jwt-Assertion itself
// with Counterpoint's verifyAccessAssertion rather than trusting that it
// came through Access. The team's certs are fetched once and again only
// for an unknown key, at most once per CERTS_REFETCH_MS; a failure to fetch
// them refuses (fail closed). The assertion is never logged or forwarded.
import { type AccessIdentity, verifyAccessAssertion } from "@polyphony/counterpoint";
import { CERTS_REFETCH_MS } from "../domain/limits.ts";
import type { ReaderConfig } from "../domain/reader.ts";

/** Fetches the team's JWK Set text (`<team>/cdn-cgi/access/certs`); throws on any failure. */
export type FetchCerts = (teamDomain: string) => Promise<string>;

export const fetchTeamCerts: FetchCerts = async (teamDomain) => {
  // "manual", not "error": workerd refuses "error" without the
  // fetch_redirect_error compatibility flag (FU-561). A redirect comes back
  // as its own 3xx and is refused here, never followed.
  const r = await fetch(`${teamDomain}/cdn-cgi/access/certs`, { redirect: "manual" });
  if (r.status !== 200) throw new Error(`certs answered ${r.status}`);
  return r.text();
};

export type Gate = { readonly ok: true; readonly identity: AccessIdentity } | { readonly ok: false };

/** One gate per Worker instance: it holds the team's certs. */
export function accessGate(fetchCerts: FetchCerts) {
  let certs: { team: string; text: string; at: number } | undefined;

  async function load(team: string, nowMs: number): Promise<string> {
    const text = await fetchCerts(team);
    if (typeof text !== "string") throw new Error("certs are not text");
    certs = { team, text, at: nowMs };
    return text;
  }

  return async function check(request: Request, config: ReaderConfig, nowMs: number): Promise<Gate> {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (token === null || token === "") return { ok: false };
    const now = Math.floor(nowMs / 1000);
    let text: string;
    try {
      text = certs !== undefined && certs.team === config.teamDomain ? certs.text : await load(config.teamDomain, nowMs);
    } catch {
      return { ok: false };
    }
    let r = await verifyAccessAssertion(token, text, config.teamDomain, config.aud, now);
    const unknownKey = !r.ok && r.error.type === "AccessAssertionRefused" && r.error.detail === "UnknownKey";
    if (unknownKey && certs !== undefined && nowMs - certs.at >= CERTS_REFETCH_MS) {
      try {
        text = await load(config.teamDomain, nowMs);
      } catch {
        return { ok: false };
      }
      r = await verifyAccessAssertion(token, text, config.teamDomain, config.aud, now);
    }
    return r.ok ? { ok: true, identity: r.value } : { ok: false };
  };
}
