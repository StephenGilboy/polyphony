// The Fermata-backed TokenAuthority (CAD-0003 PR 2, D-291): staging's and
// production's only source of a request's Subject, Grant and Scopes. It asks
// Fermata over the FERMATA service binding (Fermata's TokenAuthority
// entrypoint) and trusts nothing it sends until it has the answer's shape.
// A thrown, timed-out or ill-shaped answer, or Fermata saying it couldn't
// check the token (FU-880), is 503, never a 401 and never a pass. A refusal is 401. Lockdown (FER-0009) is 503 with the reason locked. A granted answer still goes through Counterpoint's
// held-Scope check against this environment's Owner. Nothing is cached, and
// the token is never logged, stored or forwarded.
import { checkHeldScopes } from "@polyphony/counterpoint";
import { readAnswer } from "../../domain/auth/answer.ts";
import { bearerToken } from "../../domain/auth/bearer.ts";
import { AUTHORITY_TIMEOUT_MS } from "../../domain/limits.ts";
import type { NoticeEnd } from "../../domain/owner_notice.ts";
import type { Authenticated, TokenAuthority } from "../authority.ts";
import { within } from "../within.ts";

/** Fermata's TokenAuthority entrypoint as Cadence uses it. */
export type FermataBinding = { validateToken(token: string): Promise<unknown>; recordLastUsed?: unknown; openNotice?: unknown; settleNotice?: unknown };

export function isFermataBinding(v: unknown): v is FermataBinding {
  return typeof v === "object" && v !== null && typeof (v as { validateToken?: unknown }).validateToken === "function";
}

export function fermataAuthority(fermata: FermataBinding, ownerSubjectId: string, timeoutMs = AUTHORITY_TIMEOUT_MS): TokenAuthority {
  return Object.freeze({
    async authenticate(request: Request): Promise<Authenticated> {
      const bearer = bearerToken(request.headers.get("authorization"));
      // Cadence refuses an absent or malformed token before it asks; this keeps the authority safe on its own.
      if (bearer.kind !== "token") return { ok: false, status: 401 };
      let raw: unknown;
      try {
        raw = await within(Promise.resolve().then(() => fermata.validateToken(bearer.token)), timeoutMs, "authority");
      } catch {
        return { ok: false, status: 503 };
      }
      const answer = readAnswer(raw);
      if (answer.kind === "ill-shaped" || answer.kind === "unavailable") return { ok: false, status: 503 };
      if (answer.kind === "refused") return { ok: false, status: 401 };
      // Lockdown is on (FER-0009): 503 like any Fermata that can't serve, never a 401 the client would act on.
      if (answer.kind === "locked") return { ok: false, status: 503, reason: "locked" };
      const held = checkHeldScopes(answer.scopes, answer.subjectId, ownerSubjectId);
      if (!held.ok) return { ok: false, status: 401, reason: "held_scope" };
      return { ok: true, subject: answer.subjectId, grant: answer.grantId, scopes: answer.scopes };
    },
    // Last used (D-09): any answer means Fermata handled it (false: no row changed); only a throw, a timeout or a missing method rejects.
    // Called as a method on the binding itself: on a workerd RPC stub every property is a remote method,
    // so `fermata.recordLastUsed.call(...)` would ask Fermata for a method named "call" (FU-759).
    async recordUse(grant: string): Promise<void> {
      if (typeof fermata.recordLastUsed !== "function") throw new Error("recordLastUsed missing");
      const binding = fermata as FermataBinding & { recordLastUsed(grant: string): Promise<unknown> };
      await within(Promise.resolve().then(() => binding.recordLastUsed(grant)), timeoutMs, "last_used");
    },
    // Owner notices (D-467): only Fermata's own true counts. A Fermata without the methods rejects, and then no such call is made.
    async openNotice(id: string, grant: string, tool: string, slug: string | null): Promise<boolean> {
      const binding = fermata as FermataBinding & { openNotice(id: string, grant: string, tool: string, slug: string | null): Promise<unknown> };
      return (await binding.openNotice(id, grant, tool, slug)) === true;
    },
    async settleNotice(id: string, end: NoticeEnd): Promise<boolean> {
      const binding = fermata as FermataBinding & { settleNotice(id: string, end: string): Promise<unknown> };
      return (await binding.settleNotice(id, end)) === true;
    },
  });
}
