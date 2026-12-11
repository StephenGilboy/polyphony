// Staging's Access gate (CAD-0002; D-46, FU-152, B19). Access sits in front
// of staging, and Cadence checks the Cf-Access-Jwt-Assertion it adds rather
// than trusting that it came through Access: Counterpoint's
// verifyAccessAssertion (Web Crypto for the RS256 signature, Counterpoint for
// everything else). The team's certs are fetched once and again only when an
// assertion names a key not seen, at most once per CERTS_REFETCH_MS; a
// failure to fetch them refuses (fail closed). The assertion and the
// CF-Access-* headers are never logged or forwarded.
import { type AccessIdentity, verifyAccessAssertion } from "@polyphony/counterpoint";
import type { AccessFacts } from "../domain/config.ts";
import { CERTS_REFETCH_MS } from "../domain/limits.ts";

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

export type Gate = { readonly ok: true; readonly identity: AccessIdentity } | { readonly ok: false; readonly reason: string };

/** One gate per Cadence instance: it holds the team's certs. */
export function accessGate(fetchCerts: FetchCerts) {
  let certs: { team: string; text: string; at: number } | undefined;

  async function load(team: string, nowMs: number): Promise<string> {
    const text = await fetchCerts(team);
    if (typeof text !== "string") throw new Error("certs are not text");
    certs = { team, text, at: nowMs };
    return text;
  }

  return async function check(request: Request, access: AccessFacts, nowMs: number): Promise<Gate> {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (token === null || token === "") return { ok: false, reason: "access:missing" };
    const now = Math.floor(nowMs / 1000);
    let text: string;
    try {
      text = certs !== undefined && certs.team === access.teamDomain ? certs.text : await load(access.teamDomain, nowMs);
    } catch {
      return { ok: false, reason: "access:certs" };
    }
    let r = await verifyAccessAssertion(token, text, access.teamDomain, access.aud, now);
    const unknownKey = !r.ok && r.error.type === "AccessAssertionRefused" && r.error.detail === "UnknownKey";
    if (unknownKey && certs !== undefined && nowMs - certs.at >= CERTS_REFETCH_MS) {
      try {
        text = await load(access.teamDomain, nowMs);
      } catch {
        return { ok: false, reason: "access:certs" };
      }
      r = await verifyAccessAssertion(token, text, access.teamDomain, access.aud, now);
    }
    if (!r.ok) return { ok: false, reason: `access:${r.error.type === "AccessAssertionRefused" ? r.error.detail : r.error.type}` };
    return { ok: true, identity: r.value };
  };
}
