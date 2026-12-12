// End entries (FER-0004 drift 8, D-255): `revoked` or `expired` is written
// only for a proof the request in hand holds, for a Grant whose `granted`
// entry exists and has no end entry yet; the entry copies the granted
// entry's Subject, client and Scopes. Storage keeps one end per Grant, so a
// racing request's second entry is "already recorded" and changes nothing.
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { type Proof, endEntry } from "../../domain/oauth/index.ts";
import { type D1Database, appendAudit, grantEnded, grantedEntry } from "../storage/index.ts";
import { type FermataLog, logFermata } from "./log.ts";

/** Writes the end entry `proof` allows for `grantId`; answers whether one was written (or was already there). */
export async function writeEnd(log: FermataLog, db: D1Database, grantId: string, proof: Proof): Promise<boolean> {
  const granted = await grantedEntry(db, grantId);
  if (!granted.ok) {
    logFermata(log, "end_entry_read_failed");
    return false;
  }
  if (granted.value === null) return false;
  const ended = await grantEnded(db, grantId);
  if (!ended.ok) {
    logFermata(log, "end_entry_read_failed");
    return false;
  }
  const event = endEntry(proof, { granted: true, ended: ended.value });
  if (event === null) return ended.value;
  const g = granted.value;
  const entry = makeAuditEntry({
    event,
    subjectId: g.subjectId,
    grantId,
    ...(g.client === null ? {} : { client: { id: g.client.id, name: g.client.name } }),
    ...(g.scopes === null ? {} : { scopes: g.scopes }),
  });
  if (!entry.ok) return false;
  const r = await appendAudit(db, entry.value);
  if (!r.ok && r.error.code !== "already_recorded") logFermata(log, "end_entry_failed");
  return r.ok || r.error.code === "already_recorded";
}
