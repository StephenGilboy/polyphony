// Re-enrolling the Owner's authenticator on the Grants page (FER-0012,
// D-374). Start: same origin, the verified Owner's session, a fresh Owner
// code (TOTP or backup); a right code makes a Held owner request in its own
// batch and mails an Inbox code (FER-0019, D-441). No secret is drawn yet:
// the Inbox code does that (inbox_code.ts) and shows it once. Confirm: the newest unexpired Pending
// enrolment this session started (nothing from the form names it) is
// unsealed and its key checks the code through checkOwnerCode, so one
// hourly budget, one lockout and the step's spend cover it too; a code
// that releases replaces the Live enrolment, confirms this one, ends every
// other Grants session of the Owner's (FU-775) and every other Owner
// session (FER-0013, D-426, whatever their switch says), writes owner_totp_enrolled
// and owner_sessions_ended and, when it began with a backup code, replaces
// the backup set, all in one batch. Both stay open during Lockdown (D-374 rule
// 5): they issue no Grant or token. The secret, its text and its URI are
// only ever in the enrol page's body.
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { confirmCodeOf, ownerStepCodeOf, OWNER_STEP_FORM_MAX } from "../../domain/grants_view/grants_view.ts";
import { grantsSessionIsOwner, mustWaitForNextStep, pendingTimedOut, totpSource } from "../../domain/owner_grant/code.ts";
import { type AuthenticatorNotice, type OwnerStepError, renderAuthenticatorDone, renderAuthenticatorSetup } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { sameOrigin } from "../../domain/sign_in/links.ts";
import { type GrantsSession, auditStatement, commitOwnerCode, confirmEnrolment, endOtherGrantsSessions, endOtherOwnerSessions, lastUsedStep, enrolledByRequest, enrolmentRequestStands, readPendingEnrolment, replaceBackupSet } from "../storage/index.ts";
import { drawBackupSet, ownerBackupKeyFrom } from "../owner_grant/backup.ts";
import { checkOwnerCode } from "../owner_grant/check.ts";
import { ownerTotpSealKeyFrom, unsealOwnerTotp } from "../owner_grant/sealed.ts";
import { deployFingerprintFor, ownerTotpKeyFor, totpKey } from "../owner_grant/totp.ts";
import { formOf } from "../oauth/link.ts";
import { logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { record, spendFacts } from "../safety_log/index.ts";
import type { Pages } from "../pages.ts";
import type { GrantsContext } from "./page.ts";
import { ownerSessionHashOf } from "./owner_session.ts";
import { type InboxAnswer, mailInboxCode, newInboxRequest } from "./inbox_code.ts";
import { hexId, sessionHashOf, sessionOf } from "./session.ts";

/** What the Grants page lends these routes: its page with a code's answer, its alerts, its Audit entries and its answers. */
export interface GrantsKit {
  readonly now: () => number;
  readonly again: (request: Request, c: GrantsContext, p: Pages, session: GrantsSession, now: number, answer: AuthenticatorAnswer | InboxAnswer) => Promise<Response>;
  readonly alert: (request: Request, c: GrantsContext, p: Pages, session: GrantsSession, now: number) => (kind: "denied" | "locked" | "backup_used" | "backup_spent_reuse" | "backup_set_made" | "totp_enrolled", backupReplaced?: boolean) => void;
  readonly audit: (c: GrantsContext, event: "owner_view_denied" | "owner_totp_failed" | "owner_backup_code_used" | "owner_inbox_code_failed", subjectId: string) => Promise<void>;
  readonly guessId: () => string;
  readonly refusedCrossSite: () => Response;
  readonly seeOther: (location: string) => Response;
}

/** The Authenticator panel's answer on the Grants page: a code's error and what was typed, or a notice. */
export type AuthenticatorAnswer = { readonly at: "authenticator"; readonly error?: OwnerStepError; readonly typed?: string; readonly notice?: AuthenticatorNotice };

/** Same origin, POST and a live, verified Owner session: the session, a Response to answer instead, or null when this browser has no such session. */
export async function verifiedOwner(request: Request, c: GrantsContext, p: Pages, k: GrantsKit, now: number): Promise<GrantsSession | Response | null> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
  const url = new URL(request.url);
  if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
    logFermata(c.fermata.log, "grants_cross_site");
    return k.refusedCrossSite();
  }
  const session = await sessionOf(request, p, c.db, now, c.fermata.lifetimes.sign_in_link);
  if (session === "failed") {
    logFermata(c.fermata.log, "grants_session_read_failed");
    return unavailableNow();
  }
  return session !== null && session.ownerVerified && grantsSessionIsOwner(session.subjectId, c.fermata.ownerSubjectId) ? session : null;
}

/** POST /oauth/grants/authenticator: a fresh Owner code makes a Held owner request and mails its Inbox code; the page then asks for it. */
export async function startEnrolment(request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const session = await verifiedOwner(request, c, p, k, now);
  if (session === null) return k.seeOther("/oauth/grants");
  if (session instanceof Response) return session;
  const owner = session.subjectId;
  const [key, sealKey, fingerprint, sessionHash, backupKey] = await Promise.all([
    ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId),
    ownerTotpSealKeyFrom(c.env),
    deployFingerprintFor(c.env),
    sessionHashOf(request, p),
    ownerBackupKeyFrom(c.env),
  ]);
  if (key === null || sessionHash === null) return k.seeOther("/oauth/grants");
  const typed = ownerStepCodeOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
  // Without the seal key (or a deploy secret to record) nothing is written and no code is spent.
  if (sealKey === null || fingerprint === null) {
    logFermata(c.fermata.log, "grants_authenticator_unavailable");
    return k.again(request, c, p, session, now, { at: "authenticator", notice: "unavailable" });
  }
  const guessId = k.guessId();
  const outcome = await checkOwnerCode(c.db, { use: "new_authenticator", key, backupKey, owner, code: typed, now, guessId });
  if (outcome.kind === "failed") return unavailableNow();
  const alert = k.alert(request, c, p, session, now);
  const refused = await refusal(c, k, alert, owner, outcome);
  if (refused !== null) return k.again(request, c, p, session, now, { at: "authenticator", error: refused, typed });
  if (outcome.kind !== "Held") return unavailableNow();

  const backup = "backup" in outcome.spend;
  const held = await newInboxRequest(c, p, { purpose: outcome.proof, beganWith: backup ? "backup" : "totp", owner, sessionHash, fingerprint, now });
  if (held === null) {
    logFermata(c.fermata.log, "grants_authenticator_failed");
    return unavailableNow();
  }
  if (!(await record(c.env, c.fermata.log, spendFacts(outcome.spend, guessId)))) return unavailableNow();
  const committed = await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, held.statements);
  if (!committed.ok || !committed.value) {
    // A racing code took this step, or D1 refused the batch: nothing was asked for and this guess stays counted.
    if (committed.ok) await k.audit(c, "owner_totp_failed", owner);
    logFermata(c.fermata.log, "grants_authenticator_failed");
    return unavailableNow();
  }
  if (backup) {
    await k.audit(c, "owner_backup_code_used", owner);
    alert("backup_used");
  }
  logFermata(c.fermata.log, "grants_authenticator_asked");
  // The page waits for the send, so it can say that no mail is coming.
  if (!(await mailInboxCode(request, c, p, held, now))) return k.again(request, c, p, session, now, { at: "authenticator", notice: "unmailed" });
  return k.seeOther("/oauth/grants");
}

/** POST /oauth/grants/authenticator/confirm: a code from the Pending secret makes it Live. */
export async function confirmEnrolmentRoute(request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const session = await verifiedOwner(request, c, p, k, now);
  if (session === null) return k.seeOther("/oauth/grants");
  if (session instanceof Response) return session;
  const owner = session.subjectId;
  const sessionRef = await sessionHashOf(request, p);
  const pending = sessionRef === null ? null : await readPendingEnrolment(c.db, owner, sessionRef);
  if (pending === null || !pending.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return unavailableNow();
  }
  if (pending.value === null) return k.seeOther("/oauth/grants");
  const row = pending.value;
  const expired = pendingTimedOut(row.createdAt, now);
  // An expired setup spends no code: the Owner starts again.
  if (expired !== false) return expired === null ? unavailableNow() : k.again(request, c, p, session, now, { at: "authenticator", notice: "expired" });
  // Nor does one that no Inbox code made, or that Lockdown has ended (FER-0019).
  const stands = await enrolmentRequestStands(c.db, row.enrolmentId);
  if (!stands.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return unavailableNow();
  }
  if (!stands.value) return k.again(request, c, p, session, now, { at: "authenticator", notice: "ended" });
  // A bootstrap reset since the start would outrank this setup the moment it went Live (D-374 rule 4): cancel it, as expired, rather than say it took over.
  const source = totpSource((await deployFingerprintFor(c.env)) ?? undefined, row.replacesFp);
  if (source === null) return unavailableNow();
  if (source !== "Stored") return k.again(request, c, p, session, now, { at: "authenticator", notice: source === "Deploy" ? "expired" : "unavailable" });
  const sealKey = await ownerTotpSealKeyFrom(c.env);
  const bytes = sealKey === null ? null : await unsealOwnerTotp(sealKey, row, { owner, enrolmentId: row.enrolmentId });
  const key = bytes === null ? null : await totpKey(bytes).catch((): null => null);
  if (key === null) {
    logFermata(c.fermata.log, "grants_authenticator_unavailable");
    return k.again(request, c, p, session, now, { at: "authenticator", notice: "unavailable" });
  }

  // Everything the commit writes is built before the code is checked, so a failure here spends no budget.
  const replaceSet = row.beganWith === "backup";
  const backupKey = replaceSet ? await ownerBackupKeyFrom(c.env) : null;
  const drawn = backupKey === null ? null : await drawBackupSet(c.db, backupKey);
  const setId = hexId();
  const newSet = drawn !== null && drawn.ok && drawn.value !== null ? replaceBackupSet(c.db, { owner, setId, hashes: drawn.value.hashes, now }) : null;
  const confirm = confirmEnrolment(c.db, { owner, enrolmentId: row.enrolmentId, now });
  // Every other Grants session of the Owner's ends with the old authenticator; this one stays (FU-775).
  const signOut = sessionRef === null ? null : endOtherGrantsSessions(c.db, owner, sessionRef);
  // So does every Owner session but this browser's own (FER-0013), also while the switch is off, so none comes back with it.
  const closePages = endOtherOwnerSessions(c.db, owner, await ownerSessionHashOf(request.headers.get("cookie"), p));
  const entries = [
    makeAuditEntry({ event: "owner_sessions_ended", subjectId: owner }),
    ...(replaceSet ? [makeAuditEntry({ event: "owner_backup_set_made", subjectId: owner })] : []),
  ];
  // owner_totp_enrolled checks Lockdown's mark again, in the batch itself.
  const recorded = [enrolledByRequest(c.db, row.enrolmentId), ...entries.map((e) => (e.ok ? auditStatement(c.db, e.value) : null))];
  if (confirm === null || signOut === null || closePages === null || recorded.some((s) => s === null) || (replaceSet && newSet === null)) {
    logFermata(c.fermata.log, "grants_authenticator_failed");
    return unavailableNow();
  }

  // The code that started this spent the current step, so the app's code for it can't pass yet: say wait, and count nothing.
  const used = await lastUsedStep(c.db, owner);
  const wait = used.ok ? mustWaitForNextStep(used.value, now) : null;
  if (wait === null) return unavailableNow();
  if (wait) return new Response(renderAuthenticatorSetup({ ...p.shell, wait: true }), { status: 409, headers: pageHeaders(p.config.hsts) });

  const typed = confirmCodeOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
  const guessId = k.guessId();
  // Only a TOTP code from the new secret confirms it: no backup code, and not the old authenticator's.
  const outcome = await checkOwnerCode(c.db, { use: "confirm_authenticator", key, backupKey: null, owner, code: typed, now, guessId });
  if (outcome.kind === "failed") return unavailableNow();
  const alert = k.alert(request, c, p, session, now);
  const refused = await refusal(c, k, alert, owner, outcome);
  const page = (error: OwnerStepError, status: number) => new Response(renderAuthenticatorSetup({ ...p.shell, error, typed }), { status, headers: pageHeaders(p.config.hsts) });
  if (refused !== null) return page(refused, refused === "locked" ? 429 : 400);
  if (outcome.kind !== "Release") return unavailableNow();

  if (!(await record(c.env, c.fermata.log, [{ kind: "authenticator", at: now, id: row.enrolmentId, replacesFp: row.replacesFp }, ...(replaceSet ? [{ kind: "backup-set" as const, at: now, id: setId }] : [])]))) return unavailableNow();
  const statements = [...confirm, signOut, closePages, ...(newSet ?? []), ...recorded.filter((s) => s !== null)];
  const committed = await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, statements);
  if (!committed.ok || !committed.value) {
    // A racing confirm or code took this step, or D1 refused the batch: nothing changed, the old authenticator still works and this guess stays counted.
    if (committed.ok) await k.audit(c, "owner_totp_failed", owner);
    logFermata(c.fermata.log, "grants_authenticator_failed");
    return unavailableNow();
  }
  alert("totp_enrolled", replaceSet);
  logFermata(c.fermata.log, "grants_authenticator_enrolled");
  const codes = replaceSet && drawn !== null && drawn.ok && drawn.value !== null ? { codes: drawn.value.shown } : {};
  return new Response(renderAuthenticatorDone({ ...p.shell, ownPages: c.fermata.ownerPages, ...codes }), { status: 200, headers: pageHeaders(p.config.hsts) });
}

type Outcome = Awaited<ReturnType<typeof checkOwnerCode>>;

/** A code that didn't release, as the Grants page answers it (alerts, Audit and log as at the Owner step); null for a release. */
async function refusal(c: GrantsContext, k: GrantsKit, alert: ReturnType<GrantsKit["alert"]>, owner: string, outcome: Outcome): Promise<OwnerStepError | null> {
  if ((outcome.kind === "Refuse" || outcome.kind === "Deny") && outcome.spentReuse) alert("backup_spent_reuse");
  if (outcome.kind === "Refuse") return "refused";
  if (outcome.kind === "Locked") {
    alert("locked");
    return "locked";
  }
  if (outcome.kind === "Deny") {
    await k.audit(c, "owner_view_denied", owner);
    logFermata(c.fermata.log, "grants_owner_denied");
    alert("denied");
    return "locked";
  }
  return null;
}
