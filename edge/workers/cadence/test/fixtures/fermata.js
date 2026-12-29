// A stand-in for Fermata's TokenAuthority entrypoint (CAD-0003 PR 2), bound
// to Cadence as FERMATA in every test environment. It answers by the bearer
// token's name, shaped like Fermata's TokenAnswer (edge/workers/fermata/
// src/domain/oauth/index.ts; test/auth/fermata-contract.test.ts feeds
// Fermata's own tokenAnswer() output to Cadence's readAnswer), and counts
// the calls it gets, in all and per token. It also keeps every last-used
// report it gets (D-09), in order, so a test can see one cross the real
// binding (FU-759), and every Owner notice (D-467). Plain JS: no imports beyond the
// runtime's own.
import { WorkerEntrypoint } from "cloudflare:workers";

const SUBJECT = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const LATER = 4_102_444_800;
const granted = (grantId, scopes, subjectId = SUBJECT) => ({ ok: true, subjectId, grantId, scopes, expiresAt: LATER });

const ANSWERS = {
  "fermata-reader": () => granted("grant-reader", "echo:read"),
  "fermata-fugue": () => granted("grant-fugue", "fugue:read fugue:respond tonic:read"),
  // The Owner's connection that may write (vitest.config.ts's TEST_OWNER_SUBJECT_ID).
  "fermata-writer": () => granted("grant-writer", "fugue:read fugue:write", `${"B".repeat(42)}E`),
  // One reader's three Grants, since production's committed limit lets each call once a minute.
  "fermata-library-1": () => granted("grant-library-1", "repertoire:join repertoire:read"),
  "fermata-library-2": () => granted("grant-library-2", "repertoire:join repertoire:read"),
  "fermata-library-3": () => granted("grant-library-3", "repertoire:join repertoire:read"),
  "fermata-all": () => granted("grant-all", "echo:read flaky:read hanging:read inspect:read throwing:read vault:read"),
  // A visitor holding a Private Scope: Fermata must never answer this; Cadence refuses it anyway.
  "fermata-held-private": () => granted("grant-held", "echo:read arpeggio:read_private"),
  "fermata-refused": () => ({ ok: false }),
  // Lockdown is on (FER-0009, D-360): Fermata's own LOCKED_ANSWER.
  "fermata-locked": () => ({ ok: false, locked: true }),
  // Fermata couldn't check the token (FU-880): its own UNAVAILABLE_ANSWER.
  "fermata-unavailable": () => ({ ok: false, unavailable: true }),
  "fermata-ill-shaped": () => ({ ok: true, subjectId: "short", grantId: "g", scopes: "echo:read", expiresAt: LATER }),
  "fermata-extra-key": () => ({ ok: false, why: "a reason Fermata never sends" }),
  "fermata-throws": () => {
    throw new Error("fermata is down");
  },
  "fermata-hangs": () => new Promise(() => {}),
  // Granted on its first call, refused after it (a Grant revoked between two calls).
  "fermata-revoked-after-first": (n) => (n === 1 ? granted("grant-revoked", "echo:read") : { ok: false }),
};

let calls = 0;
const perToken = new Map();
const lastUsed = [];
const notices = [];

export class TokenAuthority extends WorkerEntrypoint {
  async validateToken(token) {
    calls += 1;
    const n = (perToken.get(token) ?? 0) + 1;
    perToken.set(token, n);
    const answer = Object.hasOwn(ANSWERS, token) ? ANSWERS[token] : () => ({ ok: false });
    return answer(n);
  }
  // OVT-0003: Lockdown was never pressed. Tests that need it on or unknown pass their own FERMATA.
  async lockdownState() {
    return "off";
  }
  async callCount(token) {
    return token === undefined ? calls : (perToken.get(token) ?? 0);
  }

  // Fermata's answer: true when a row changed. The stand-in always says true.
  async recordLastUsed(grantId) {
    lastUsed.push(grantId);
    return true;
  }
  // Owner notices (D-467), kept in order with the end each was given.
  async openNotice(id, grantId, tool, slug) {
    notices.push({ id, grantId, tool, slug, end: null });
    return true;
  }
  async settleNotice(id, end) {
    const n = notices.find((o) => o.id === id);
    if (n !== undefined) n.end = end;
    return end === "nothing" || n !== undefined;
  }
  async noticesGiven() {
    return notices.map((n) => ({ ...n }));
  }
  async lastUsedReports() {
    return [...lastUsed];
  }
}

export default { fetch: () => new Response(null, { status: 404 }) };
