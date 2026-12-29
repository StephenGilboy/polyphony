// The TokenAuthority entrypoint (FER-0004, B4): what Cadence calls over its
// service binding, and nothing else can reach (it has no route). One
// refusal for every token that isn't a live Grant's for this environment's
// resource. A check that couldn't be made (a store that can't answer, a
// Fermata that refused to start) is never a pass and never that refusal: it
// answers `unavailable`, since the token may be fine (FU-880, D-291). While
// Lockdown is on, a Grant's check answers `locked` (FER-0009, D-360).
// lockdownState() answers Lockdown for Cadence's PublicChat, which holds no
// token (OVT-0003, FU-728): Counterpoint decides from the read, and anything
// that can't be read is unknown.
// openNotice() and settleNotice() keep what the Owner is mailed when the
// public blog changes (FER-0027, D-467): stored before Cadence makes the
// call, and settled when it knows how the call ended. Neither asks about
// Lockdown, since a call that had begun may end after the press.
import { WorkerEntrypoint } from "cloudflare:workers";
import { LOCKED_ANSWER, type TokenAnswer, UNAVAILABLE_ANSWER, grantNamed, isGrantId, tokenAnswer } from "../../domain/oauth/index.ts";
import { type LockdownStateAnswer, grantStandingAnswer, lockdownStateAnswer } from "../../domain/oauth/standing.ts";
import { isNoticeEnd, isNoticeId, isNoticeSlug, isNoticeTool } from "../../domain/owner_notice/notice.ts";
import { mailNotices } from "../owner_notice/mail.ts";
import { startup } from "../startup.ts";
import { type D1Database, grantStanding, insertNotice, lockdownRead, recordLastUsed, settleNotice } from "../storage/index.ts";
import { nowSeconds } from "./clock.ts";
import { fermataLogFor, logFermata } from "./log.ts";
import { serverFor } from "./server.ts";

const REFUSED: TokenAnswer = Object.freeze({ ok: false as const });
const MAX_TOKEN_CHARS = 512;

export class TokenAuthority extends WorkerEntrypoint<Record<string, unknown>> {
  /** The Grant an Access token belongs to, its Scopes and expiry; one refusal; or that it is locked or couldn't be checked. */
  async validateToken(token: unknown): Promise<TokenAnswer> {
    try {
      if (typeof token !== "string" || token.length > MAX_TOKEN_CHARS) return REFUSED;
      const named = grantNamed(token);
      if (named === null) return REFUSED;
      const st = await startup(this.env);
      const server = await serverFor(this.env);
      if (!st.ok || server === null) return UNAVAILABLE_ANSWER;
      const v = await server.validateToken(st.fermata.resource, token, this.env);
      if (v === null) return REFUSED;
      const standing = await grantStanding(this.env["DB"] as D1Database, named.grantId);
      if (!standing.ok) {
        logFermata(st.fermata.log, "authority_end_read_failed");
        return UNAVAILABLE_ANSWER;
      }
      const answer = grantStandingAnswer(standing.value, "McpCall");
      if (answer === "Locked") return LOCKED_ANSWER;
      return tokenAnswer({ userId: v.userId, props: v.props, scope: v.scope, expiresAt: v.expiresAt }, named, answer === "Refused", st.fermata.ownerSubjectId, st.fermata.liveMotifs);
    } catch {
      logFermata(fermataLogFor(this.env), "authority_check_failed");
      return UNAVAILABLE_ANSWER;
    }
  }

  /** Lockdown's state for a call with no token: on, off, or unknown when it can't be read. Reads nothing a caller chose and writes nothing. */
  async lockdownState(): Promise<LockdownStateAnswer> {
    try {
      const st = await startup(this.env);
      if (!st.ok) return "unknown";
      const read = await lockdownRead(this.env["DB"] as D1Database);
      return read.ok ? lockdownStateAnswer(read.value) : "unknown";
    } catch {
      return "unknown";
    }
  }

  /** Records that Cadence used a Grant now; answers whether a row changed. A failed write is logged, without the Grant (FU-667). */
  async recordLastUsed(grantId: unknown): Promise<boolean> {
    try {
      if (!isGrantId(grantId)) return false;
      const st = await startup(this.env);
      if (!st.ok) return false;
      const r = await recordLastUsed(this.env["DB"] as D1Database, grantId, nowSeconds());
      if (!r.ok) logFermata(st.fermata.log, "last_used_record_failed");
      return r.ok && r.value;
    } catch {
      logFermata(fermataLogFor(this.env), "last_used_record_failed");
      return false;
    }
  }
  /** Stores an Owner notice before Cadence calls a Tool that can change the public blog. True only once it is stored: on anything else Cadence doesn't make the call. */
  async openNotice(id: unknown, grantId: unknown, tool: unknown, slug: unknown): Promise<boolean> {
    try {
      if (!isNoticeId(id) || !isGrantId(grantId) || !isNoticeTool(tool) || (slug !== null && !isNoticeSlug(slug))) return false;
      const st = await startup(this.env);
      if (!st.ok) return false;
      const r = await insertNotice(this.env["DB"] as D1Database, { id, grantId, tool, slug, openedAt: nowSeconds() });
      if (!r.ok) logFermata(st.fermata.log, "owner_notice_failed");
      return r.ok && r.value;
    } catch {
      logFermata(fermataLogFor(this.env), "owner_notice_failed");
      return false;
    }
  }

  /** Records how a noticed call ended; the mail, if one is due at once, goes after the answer. False when it couldn't be recorded: the notice then stays open, and is mailed as "may have". */
  async settleNotice(id: unknown, end: unknown): Promise<boolean> {
    try {
      if (!isNoticeId(id) || !isNoticeEnd(end)) return false;
      const st = await startup(this.env);
      if (!st.ok) return false;
      const db = this.env["DB"] as D1Database;
      const now = nowSeconds();
      const r = await settleNotice(db, id, end, now);
      if (!r.ok) logFermata(st.fermata.log, "owner_notice_failed");
      if (!r.ok || !r.value) return false;
      if (end !== "nothing") this.ctx.waitUntil(mailNotices(this.env, st.fermata, db, now, "at_once").catch(() => logFermata(st.fermata.log, "owner_notice_failed")));
      return true;
    } catch {
      logFermata(fermataLogFor(this.env), "owner_notice_failed");
      return false;
    }
  }
}
