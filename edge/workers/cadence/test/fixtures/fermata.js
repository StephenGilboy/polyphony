// A stand-in for Fermata's TokenAuthority entrypoint (CAD-0003 PR 2), bound
// to Cadence as FERMATA in every test environment. It answers by the bearer
// token's name, the way Fermata's real answers look (edge/workers/fermata/
// src/domain/oauth/index.ts TokenAnswer; Fermata's own suite checks that
// Cadence's reader accepts them), and counts the calls it gets. Plain JS:
// no imports beyond the runtime's own.
import { WorkerEntrypoint } from "cloudflare:workers";

const SUBJECT = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const LATER = 4_102_444_800;
const granted = (grantId, scopes, subjectId = SUBJECT) => ({ ok: true, subjectId, grantId, scopes, expiresAt: LATER });

const ANSWERS = {
  "fermata-reader": () => granted("grant-reader", "echo:read"),
  "fermata-all": () => granted("grant-all", "echo:read flaky:read hanging:read inspect:read throwing:read vault:read"),
  // A visitor holding a Private Scope: Fermata must never answer this; Cadence refuses it anyway.
  "fermata-held-private": () => granted("grant-held", "echo:read arpeggio:read_private"),
  "fermata-refused": () => ({ ok: false }),
  "fermata-ill-shaped": () => ({ ok: true, subjectId: "short", grantId: "g", scopes: "echo:read", expiresAt: LATER }),
  "fermata-extra-key": () => ({ ok: false, why: "a reason Fermata never sends" }),
  "fermata-throws": () => {
    throw new Error("fermata is down");
  },
  "fermata-hangs": () => new Promise(() => {}),
};

let calls = 0;

export class TokenAuthority extends WorkerEntrypoint {
  async validateToken(token) {
    calls += 1;
    const answer = Object.hasOwn(ANSWERS, token) ? ANSWERS[token] : () => ({ ok: false });
    return answer();
  }
  async callCount() {
    return calls;
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
