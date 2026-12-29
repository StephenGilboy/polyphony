// The TokenAuthority seam (CAD-0002): the only source of a request's
// Subject, Grant and Scopes. In staging and production it is Fermata, over
// the FERMATA service binding (CAD-0003 PR 2, D-291); tests and the dev
// entry inject the testkit's. D-140's Access authority is retired: the
// Access gate in front of staging stays, and never stands in for a token.
import { parseOwnerSubject } from "@polyphony/counterpoint";
import type { NoticeEnd } from "../domain/owner_notice.ts";
import { fermataAuthority, isFermataBinding } from "./auth/fermata.ts";

/** A token's call context, or a refusal: 401 for a token that isn't a live Grant's, 503 when Fermata can't be asked or Lockdown is on. */
export type Authenticated =
  | { ok: true; subject: string; grant: string; scopes: string }
  | { ok: false; status: 401; reason?: "held_scope" }
  | { ok: false; status: 503; reason?: "locked" };

export interface TokenAuthority {
  /** Resolves the request's bearer token to who it acts for, its Grant and its Scopes (the OAuth scope string), or refuses. */
  authenticate(request: Request): Promise<Authenticated>;
  /** Reports that a Grant was used now (D-09); resolves once the authority answered, rejects on a failure or timeout. */
  recordUse(grant: string): Promise<void>;
  /** Stores an Owner notice before a call that can change the public blog (D-467): true only once it is stored. Without a time limit, because a caller that stops waiting still has to know when it is over. */
  openNotice(id: string, grant: string, tool: string, slug: string | null): Promise<boolean>;
  /** Says how a noticed call ended: true once that is recorded. No time limit either. */
  settleNotice(id: string, end: NoticeEnd): Promise<boolean>;
}

/** The authority for an env: Fermata in staging and production, when its binding and the Owner's SubjectId are there; none otherwise (503). */
export function authorityFor(env: Readonly<Record<string, unknown>>): TokenAuthority | undefined {
  const environment = env.POLYPHONY_ENVIRONMENT;
  if (environment !== "staging" && environment !== "production") return undefined;
  const binding = env.FERMATA;
  const owner = env.CADENCE_OWNER_SUBJECT_ID;
  if (!isFermataBinding(binding) || typeof owner !== "string") return undefined;
  const parsed = parseOwnerSubject(owner);
  if (!parsed.ok) return undefined;
  return fermataAuthority(binding, parsed.value);
}
