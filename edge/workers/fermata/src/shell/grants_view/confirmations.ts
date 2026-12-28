// Opening and using a Confirmation (FER-0013, D-426), for the OwnerPages
// entrypoint. Each needs a live Owner session, and noting its use; every
// reason to say no is the same null, logged only when storage failed.
// Nothing here logs a reference, a digest or a count.
import { checkConfirmation, useStep } from "@polyphony/counterpoint";
import { confirmationHashInput } from "../../domain/grants_view/owner_confirmation.ts";
import { logFermata } from "../oauth/log.ts";
import { type Pages, keyedHash } from "../pages.ts";
import { type StoredConfirmation, openConfirmation, readConfirmation, useConfirmation } from "../storage/index.ts";
import { type OwnerSessionAsk, useOwnerSession } from "./owner_session.ts";

export const confirmationHash = (p: Pages, reference: string): Promise<string> => keyedHash(p.key, confirmationHashInput(reference));

/** What a stored Confirmation says and where it returns to, from Counterpoint; null when this code no longer knows its kind or counts. */
export function pageOf(c: StoredConfirmation): { readonly sentence: string; readonly return_path: string } | null {
  try {
    const r = checkConfirmation(c.row.kind, c.digest, JSON.parse(c.counts) as Record<string, number>);
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}

/** Stores one thing the Owner may confirm in this session, and answers `reference`; the session's earlier one of that kind ends. */
export async function openOwnerConfirmation(a: OwnerSessionAsk, o: { readonly kind: string; readonly digest: string; readonly counts: Readonly<Record<string, number>>; readonly reference: string }): Promise<{ readonly reference: string } | null> {
  const session = await useOwnerSession(a);
  if (session === null || session === "failed" || !checkConfirmation(o.kind, o.digest, o.counts).ok) return null;
  const made = await openConfirmation(a.db, { hash: await confirmationHash(a.pages, o.reference), sessionHash: session.hash, kind: o.kind, digest: o.digest, counts: JSON.stringify(o.counts), now: a.now });
  if (!made.ok) {
    logFermata(a.fermata.log, "owner_confirm_failed");
    return null;
  }
  return Object.freeze({ reference: o.reference });
}

/** Uses a confirmed one as `kind`, once: the kind and digest it was opened with. Asked as another kind it is refused and stays as it was. */
export async function useOwnerConfirmation(a: OwnerSessionAsk, o: { readonly kind: string; readonly reference: string }): Promise<{ readonly kind: string; readonly digest: string } | null> {
  const session = await useOwnerSession(a);
  if (session === null || session === "failed") return null;
  const key = { hash: await confirmationHash(a.pages, o.reference), sessionHash: session.hash };
  const read = await readConfirmation(a.db, key);
  const step = read.ok && read.value !== null ? useStep(read.value.row, o.kind, true, a.now) : null;
  if (read.ok && (step === null || !step.ok || step.value !== "Go")) return null;
  const used = read.ok ? await useConfirmation(a.db, key, o.kind, a.now) : read;
  if (!used.ok) {
    logFermata(a.fermata.log, "owner_confirm_failed");
    return null;
  }
  return used.value;
}
