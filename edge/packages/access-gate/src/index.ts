// @polyphony/access-gate (FER-0014; D-46, FU-152, B19): staging's Access
// gate, one for every Worker behind Access. Access sits in front of staging,
// and a Worker checks the Cf-Access-Jwt-Assertion it adds rather than
// trusting that the request came through Access: Counterpoint's
// verifyAccessAssertion (Web Crypto for the RS256 signature, Counterpoint for
// everything else). The team's certs are held for CERTS_MAX_AGE_MS at most,
// and fetched again sooner when an assertion names a key not seen. Only a key
// list is held. A fetch that has ended, good or failed, keeps the next one
// back until CERTS_REFETCH_MS after the request that made it. Certs that
// can't be had refuse (fail closed). The assertion and the CF-Access-*
// headers are never logged or forwarded.
import { type AccessFacts, type AccessIdentity, isAccessKeyList, verifyAccessAssertion } from "@polyphony/counterpoint";

/** How long after a request that fetched the team's certs, well or not, another may: counted from that request, once its fetch has ended. */
export const CERTS_REFETCH_MS = 60_000;

/** The longest the team's certs are used before they are fetched again: how long a key Access has withdrawn can still admit. */
export const CERTS_MAX_AGE_MS = 15 * 60_000;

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

/** Who Access admitted, or why not: a fixed word that holds nothing from the request. */
export type Gate = { readonly ok: true; readonly identity: AccessIdentity } | { readonly ok: false; readonly reason: string };

/** One gate per Worker instance: it holds the team's certs. */
export function accessGate(fetchCerts: FetchCerts) {
  // Both times are those of the request that asked, so certs are never
  // thought newer than they are.
  let held: { readonly team: string; readonly text: string; readonly at: number } | undefined;
  let tried: { readonly team: string; readonly at: number } | undefined;

  const mayFetch = (team: string, nowMs: number) => tried?.team !== team || nowMs - tried.at >= CERTS_REFETCH_MS;

  /**
   * Fetches and holds the team's certs; undefined when they can't be had.
   * The fetch counts towards the interval once it has ended, from the time of
   * the request that asked, so after a slow one the wait is shorter. Until
   * then each request fetches for itself, because in Workers one request
   * can't wait on another's fetch, and refusing them would refuse good ones
   * at every start.
   * A fetch asked for earlier never replaces the outcome of a later one.
   */
  async function load(team: string, nowMs: number): Promise<string | undefined> {
    let text: string | undefined;
    try {
      const answer = await fetchCerts(team);
      if (isAccessKeyList(answer)) text = answer;
    } catch {
      // No certs: the caller refuses.
    }
    if (tried?.team !== team || nowMs >= tried.at) tried = { team, at: nowMs };
    if (text !== undefined && (held?.team !== team || nowMs >= held.at)) held = { team, text, at: nowMs };
    return text;
  }

  return async function check(request: Request, access: AccessFacts, nowMs: number): Promise<Gate> {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (token === null || token === "") return { ok: false, reason: "access:missing" };
    const { teamDomain: team, aud } = access;
    const verify = (certs: string) => verifyAccessAssertion(token, certs, team, aud, Math.floor(nowMs / 1000));

    let text = held?.team === team && nowMs - held.at < CERTS_MAX_AGE_MS ? held.text : undefined;
    if (text === undefined && mayFetch(team, nowMs)) text = await load(team, nowMs);
    if (text === undefined) return { ok: false, reason: "access:certs" };
    let r = await verify(text);
    const unknownKey = !r.ok && r.error.type === "AccessAssertionRefused" && r.error.detail === "UnknownKey";
    if (unknownKey && mayFetch(team, nowMs)) {
      text = await load(team, nowMs);
      if (text === undefined) return { ok: false, reason: "access:certs" };
      r = await verify(text);
    }
    if (!r.ok) return { ok: false, reason: `access:${r.error.type === "AccessAssertionRefused" ? r.error.detail : r.error.type}` };
    return { ok: true, identity: r.value };
  };
}
