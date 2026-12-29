// Asking for an Owner proof on the Grants page (FER-0019, D-441): a new
// authenticator (FER-0012, D-374) or new backup codes (FER-0008 PR 4, D-36).
// Both take the same steps: same origin, the verified Owner's session, and a
// fresh Owner code (TOTP or backup). A right code is spent in the batch that
// stores a Held owner request, and an Inbox code is mailed for it. Nothing is
// drawn or made here: the Inbox code does that (inbox_code.ts). Both stay
// open during Lockdown (D-374 rule 5): they issue no Grant or token.
import { ownerStepCodeOf, OWNER_STEP_FORM_MAX } from "../../domain/grants_view/grants_view.ts";
import { formOf } from "../oauth/link.ts";
import { type FermataOutcome, logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { ownerBackupKeyFrom } from "../owner_grant/backup.ts";
import { checkOwnerCode } from "../owner_grant/check.ts";
import { ownerTotpSealKeyFrom } from "../owner_grant/sealed.ts";
import { deployFingerprintFor, ownerTotpKeyFor } from "../owner_grant/totp.ts";
import type { Pages } from "../pages.ts";
import { record, spendFacts } from "../safety_log/index.ts";
import { commitOwnerCode } from "../storage/index.ts";
import { type GrantsKit, refusal, verifiedOwner } from "./authenticator.ts";
import { mailInboxCode, newInboxRequest } from "./inbox_code.ts";
import type { GrantsContext } from "./page.ts";
import { sessionHashOf } from "./session.ts";

interface Asking {
  readonly use: "new_authenticator" | "new_backup_codes";
  /** The page's section that shows what was wrong with the Owner code. */
  readonly at: "authenticator" | "backup";
  /** The key its thing is sealed or hashed with: without it no code is spent. */
  readonly key: (env: Readonly<Record<string, unknown>>) => Promise<CryptoKey | null>;
  readonly asked: FermataOutcome;
  readonly failed: FermataOutcome;
  readonly unavailable: FermataOutcome;
}

const AUTHENTICATOR: Asking = Object.freeze({ use: "new_authenticator", at: "authenticator", key: ownerTotpSealKeyFrom, asked: "grants_authenticator_asked", failed: "grants_authenticator_failed", unavailable: "grants_authenticator_unavailable" });
const BACKUP_CODES: Asking = Object.freeze({ use: "new_backup_codes", at: "backup", key: ownerBackupKeyFrom, asked: "grants_backup_asked", failed: "grants_backup_failed", unavailable: "grants_backup_unavailable" });

/** POST /oauth/grants/authenticator: a fresh Owner code asks for a new authenticator. */
export const startEnrolment = (request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> => ask(AUTHENTICATOR, request, c, p, k);

/** POST /oauth/grants/backup-codes: a fresh Owner code asks for new backup codes. */
export const startBackupSet = (request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> => ask(BACKUP_CODES, request, c, p, k);

async function ask(what: Asking, request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const session = await verifiedOwner(request, c, p, k, now);
  if (session === null) return k.seeOther("/oauth/grants");
  if (session instanceof Response) return session;
  const owner = session.subjectId;
  const [key, making, fingerprint, sessionHash, backupKey] = await Promise.all([
    ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId),
    what.key(c.env),
    deployFingerprintFor(c.env),
    sessionHashOf(request, p),
    ownerBackupKeyFrom(c.env),
  ]);
  if (key === null || sessionHash === null) return k.seeOther("/oauth/grants");
  const typed = ownerStepCodeOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
  // Without its key (or a deploy secret to record) nothing is written and no code is spent.
  if (making === null || fingerprint === null) {
    logFermata(c.fermata.log, what.unavailable);
    return what.at === "authenticator" ? k.again(request, c, p, session, now, { at: "authenticator", notice: "unavailable" }) : unavailableNow();
  }
  const guessId = k.guessId();
  const outcome = await checkOwnerCode(c.db, { use: what.use, key, backupKey, owner, code: typed, now, guessId });
  if (outcome.kind === "failed") return unavailableNow();
  const alert = k.alert(request, c, p, session, now);
  const refused = await refusal(c, k, alert, owner, outcome);
  if (refused !== null) return k.again(request, c, p, session, now, { at: what.at, error: refused, typed });
  if (outcome.kind !== "Held") return unavailableNow();

  const backup = "backup" in outcome.spend;
  const held = await newInboxRequest(c, p, { purpose: outcome.proof, beganWith: backup ? "backup" : "totp", owner, sessionHash, fingerprint, now });
  if (held === null) {
    logFermata(c.fermata.log, what.failed);
    return unavailableNow();
  }
  if (!(await record(c.env, c.fermata.log, spendFacts(outcome.spend, guessId)))) return unavailableNow();
  const committed = await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, held.statements);
  if (!committed.ok || !committed.value) {
    // A racing code took this step, or D1 refused the batch: nothing was asked for and this guess stays counted.
    if (committed.ok) await k.audit(c, "owner_totp_failed", owner);
    logFermata(c.fermata.log, what.failed);
    return unavailableNow();
  }
  if (backup) {
    await k.audit(c, "owner_backup_code_used", owner);
    alert("backup_used");
  }
  logFermata(c.fermata.log, what.asked);
  // The page waits for the send, so it can say that no mail is coming. The request stays open for Send it again.
  if (!(await mailInboxCode(request, c, p, { ...held, askedAt: now, again: false }))) return k.again(request, c, p, session, now, { at: "inbox", notice: "unmailed" });
  return k.seeOther("/oauth/grants");
}
