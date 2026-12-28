// The Owner session in the shell (FER-0013, D-426): read from its cookie by
// its keyed hash, judged by Counterpoint, and only while the switch is on.
// Every reason to say no is the same null, logged only when storage failed.
// Nothing here logs the id or its hash.
import { lastSeenDue, ownerSessionAlive, ownerSessionEndsAt } from "@polyphony/counterpoint";
import { ownerSessionHashInput, ownerSessionIdOf } from "../../domain/grants_view/owner_session.ts";
import { grantsSessionIsOwner } from "../../domain/owner_grant/code.ts";
import { logFermata } from "../oauth/log.ts";
import { type Pages, keyedHash } from "../pages.ts";
import type { Fermata } from "../startup.ts";
import { type D1Database, ownerSessionSeen, readOwnerSession } from "../storage/index.ts";

/** Who asks: the request's Cookie header, and what the answer is worked out from. */
export interface OwnerSessionAsk {
  readonly cookie: string | null;
  readonly pages: Pages;
  readonly db: D1Database;
  readonly fermata: Pick<Fermata, "log" | "ownerPages" | "ownerSubjectId">;
  readonly now: number;
}

/** A live Owner session, as the Owner's pages see it. */
export type LiveOwnerSession = { readonly subjectId: string; readonly endsAt: number };

/** The keyed hash of the Owner session id in this Cookie header, or null for none that is well formed. */
export async function ownerSessionHashOf(cookie: string | null, p: Pages): Promise<string | null> {
  const id = ownerSessionIdOf(cookie);
  return id === null ? null : keyedHash(p.key, ownerSessionHashInput(id));
}

type Found = LiveOwnerSession & { readonly hash: string; readonly lastSeen: number };

async function find(a: OwnerSessionAsk): Promise<Found | null | "failed"> {
  if (!a.fermata.ownerPages) return null;
  const hash = await ownerSessionHashOf(a.cookie, a.pages);
  if (hash === null) return null;
  const read = await readOwnerSession(a.db, hash);
  if (!read.ok) {
    logFermata(a.fermata.log, "owner_session_failed");
    return "failed";
  }
  if (read.value === null || !grantsSessionIsOwner(read.value.subjectId, a.fermata.ownerSubjectId)) return null;
  const { row, lockdown, subjectId } = read.value;
  const alive = ownerSessionAlive(row, lockdown, a.now);
  const endsAt = ownerSessionEndsAt(row.createdAt);
  if (!alive.ok || !alive.value || !endsAt.ok) return null;
  return { subjectId, endsAt: endsAt.value, hash, lastSeen: row.lastSeen };
}

/** Whether this browser has a live Owner session, for the Grants page: looking is not a use. */
export async function ownerSessionLive(a: OwnerSessionAsk): Promise<boolean | "failed"> {
  const found = await find(a);
  return found === "failed" ? found : found !== null;
}

/**
 * The live Owner session behind this Cookie header with its row's hash,
 * noting the use; null for none, "failed" when storage didn't answer
 * (logged). A use that can't be noted is a failure too: otherwise a session
 * in use would outlive its unused hour's record.
 */
export async function useOwnerSession(a: OwnerSessionAsk): Promise<(LiveOwnerSession & { readonly hash: string }) | null | "failed"> {
  const found = await find(a);
  if (found === null || found === "failed") return found;
  const due = lastSeenDue(found.lastSeen, a.now);
  if (!due.ok) return null;
  if (due.value && !(await ownerSessionSeen(a.db, found.hash, a.now)).ok) {
    logFermata(a.fermata.log, "owner_session_failed");
    return "failed";
  }
  return Object.freeze({ subjectId: found.subjectId, endsAt: found.endsAt, hash: found.hash });
}

/** The same for the Owner's pages: who it stands for and when it ends; null for every other case. */
export async function resolveOwnerSession(a: OwnerSessionAsk): Promise<LiveOwnerSession | null> {
  const used = await useOwnerSession(a);
  return used === null || used === "failed" ? null : Object.freeze({ subjectId: used.subjectId, endsAt: used.endsAt });
}
