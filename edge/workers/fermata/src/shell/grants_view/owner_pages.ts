// The OwnerPages entrypoint (FER-0013, D-426): what Cadence asks for the
// Owner's own pages on the rest of the site. Only Cadence may bind it (the
// environments check's owner-pages-binder rule) and it has no route. Every
// refusal is the same one, a throw included: the caller can't tell a session
// that ended from Lockdown, the switch being off or a store that failed.
// Fermata's own log can, and never holds the cookie, the reference, the
// digest or the counts.
import { WorkerEntrypoint } from "cloudflare:workers";
import { grantableScopes, liveScopes } from "@polyphony/counterpoint";
import { isReference } from "../../domain/grants_view/owner_confirmation.ts";
import { isOwnerCookieAlone } from "../../domain/grants_view/owner_session.ts";
import { nowSeconds } from "../oauth/clock.ts";
import { fermataLogFor, logFermata } from "../oauth/log.ts";
import { random32 } from "../oauth/sign_in/email.ts";
import { pagesFor } from "../pages.ts";
import { type Fermata, startup } from "../startup.ts";
import type { D1Database } from "../storage/index.ts";
import { openOwnerConfirmation, useOwnerConfirmation } from "./confirmations.ts";
import { type OwnerSessionAsk, resolveOwnerSession } from "./owner_session.ts";

export type Refusal = { readonly ok: false };
/** Who the browser's Owner session stands for, the Scopes that hold there (space-separated) and when it ends, in Unix seconds. */
export type OwnerSessionAnswer = { readonly ok: true; readonly subjectId: string; readonly scopes: string; readonly endsAt: number };
export type OpenedConfirmation = { readonly ok: true; readonly reference: string };
export type UsedConfirmation = { readonly ok: true; readonly kind: string; readonly digest: string };

const REFUSED: Refusal = Object.freeze({ ok: false as const });

/** The counts as plain numbers by name, or null for anything else. Which names and numbers a kind takes is Counterpoint's rule. */
function countsOf(v: unknown): Readonly<Record<string, number>> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.every((e): e is [string, number] => typeof e[1] === "number") ? Object.fromEntries(entries) : null;
}

/**
 * Each method takes `cookie`: the Owner session's cookie alone, as
 * `__Host-fermata-owner=<id>`. A header that carries anything beside it is
 * refused, so the Grants page's cookie never leaves the browser's own
 * requests to Fermata.
 */
export class OwnerPages extends WorkerEntrypoint<Record<string, unknown>> {
  /** Who this browser's Owner session stands for. A use of the session. */
  async session(cookie: unknown): Promise<OwnerSessionAnswer | Refusal> {
    return this.#answer(cookie, async (ask) => {
      const live = await resolveOwnerSession(ask);
      if (live === null) return null;
      const all = grantableScopes(live.subjectId, ask.fermata.ownerSubjectId);
      const scopes = all.ok ? liveScopes(all.value.join(" "), ask.fermata.liveMotifs) : all;
      return scopes.ok ? { ok: true, subjectId: live.subjectId, scopes: scopes.value.join(" "), endsAt: live.endsAt } : null;
    });
  }

  /**
   * Stores one thing the Owner may confirm in this session, and answers its
   * reference; the session's earlier one of that kind ends. The confirm page
   * shows `counts` as they are given here: Fermata can't know whether they
   * fit `digest`, so whoever opens one makes both from the same list.
   */
  async openConfirmation(cookie: unknown, kind: unknown, digest: unknown, counts: unknown): Promise<OpenedConfirmation | Refusal> {
    return this.#answer(cookie, async (ask) => {
      const plain = countsOf(counts);
      if (typeof kind !== "string" || typeof digest !== "string" || plain === null) return null;
      const made = await openOwnerConfirmation(ask, { kind, digest, counts: plain, reference: random32() });
      return made === null ? null : { ok: true, reference: made.reference };
    });
  }

  /** Uses a confirmed one as this kind, once: the kind and digest it was opened with. Act on that digest and nothing else. */
  async useConfirmation(cookie: unknown, kind: unknown, reference: unknown): Promise<UsedConfirmation | Refusal> {
    return this.#answer(cookie, async (ask) => {
      if (typeof kind !== "string" || !isReference(reference)) return null;
      const used = await useOwnerConfirmation(ask, { kind, reference });
      return used === null ? null : { ok: true, kind: used.kind, digest: used.digest };
    });
  }

  /** `run`'s answer for a cookie of the right shape on a Fermata that started; every null and every throw is the one refusal. */
  async #answer<T extends { readonly ok: true }>(cookie: unknown, run: (ask: OwnerSessionAsk & { readonly fermata: Fermata }) => Promise<T | null>): Promise<T | Refusal> {
    try {
      if (!isOwnerCookieAlone(cookie)) return REFUSED;
      const [st, pages] = [await startup(this.env), await pagesFor(this.env)];
      if (!st.ok || pages === null) return REFUSED;
      return (await run({ cookie, pages, db: this.env["DB"] as D1Database, fermata: st.fermata, now: nowSeconds() })) ?? REFUSED;
    } catch {
      logFermata(fermataLogFor(this.env), "owner_pages_failed");
      return REFUSED;
    }
  }
}
