// The TokenAuthority entrypoint (FER-0004, B4): what Cadence calls over its
// service binding, and nothing else can reach (it has no route). One
// refusal for every token that isn't a live Grant's for this environment's
// resource; a store that can't answer refuses too (fail closed). While
// Lockdown is on, a Grant's check answers `locked` (FER-0009, D-360).
import { WorkerEntrypoint } from "cloudflare:workers";
import { type TokenAnswer, grantNamed, isGrantId, tokenAnswer } from "../../domain/oauth/index.ts";
import { grantStandingAnswer } from "../../domain/oauth/standing.ts";
import { startup } from "../startup.ts";
import { type D1Database, grantStanding, recordLastUsed } from "../storage/index.ts";
import { nowSeconds } from "./clock.ts";
import { logFermata } from "./log.ts";
import { serverFor } from "./server.ts";

const REFUSED: TokenAnswer = Object.freeze({ ok: false as const });
/** Lockdown is on (D-360): Cadence answers 503 and reaches no Motif. */
const LOCKED: TokenAnswer = Object.freeze({ ok: false as const, locked: true as const });
const MAX_TOKEN_CHARS = 512;

export class TokenAuthority extends WorkerEntrypoint<Record<string, unknown>> {
  /** The Grant an Access token belongs to, its Scopes and expiry, or one refusal. */
  async validateToken(token: unknown): Promise<TokenAnswer> {
    try {
      if (typeof token !== "string" || token.length > MAX_TOKEN_CHARS) return REFUSED;
      const named = grantNamed(token);
      if (named === null) return REFUSED;
      const st = await startup(this.env);
      const server = await serverFor(this.env);
      if (!st.ok || server === null) return REFUSED;
      const v = await server.validateToken(st.fermata.resource, token, this.env);
      if (v === null) return REFUSED;
      const standing = await grantStanding(this.env["DB"] as D1Database, named.grantId);
      if (!standing.ok) {
        logFermata(st.fermata.log, "authority_end_read_failed");
        return REFUSED;
      }
      const answer = grantStandingAnswer(standing.value, "McpCall");
      if (answer === "Locked") return LOCKED;
      return tokenAnswer({ userId: v.userId, props: v.props, scope: v.scope, expiresAt: v.expiresAt }, named, answer === "Refused", st.fermata.ownerSubjectId);
    } catch {
      return REFUSED;
    }
  }

  /** Records that Cadence used a Grant now; answers whether a row changed. */
  async recordLastUsed(grantId: unknown): Promise<boolean> {
    try {
      if (!isGrantId(grantId)) return false;
      const st = await startup(this.env);
      if (!st.ok) return false;
      const r = await recordLastUsed(this.env["DB"] as D1Database, grantId, nowSeconds());
      return r.ok && r.value;
    } catch {
      return false;
    }
  }
}
