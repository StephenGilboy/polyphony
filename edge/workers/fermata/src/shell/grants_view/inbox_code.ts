// The Inbox code in the shell (FER-0019, D-441). A right Owner code that
// would make an Owner proof only makes a Held owner request, and mails a code
// for it. This is where that code is typed: the same origin, the Grants
// session that asked, the purpose the form showed. The order matters: read the
// request, ask Counterpoint whether it is open, count the try, ask what the
// try does, and only then make the thing, in one batch with using the request
// up. Send it again and Cancel are here too, for the same session's request.
// Every refusal but a wrong code with tries left is the same page. No
// address, log line or Audit entry holds the code, and the mail holds no link.
import { type HeldRequestState, MAX_INBOX_MAILS, MAX_INBOX_TRIES, type OwnerProof, type RequestBegan, heldRequestState, inboxTry, lockdownState } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { GRANTS_PATH, OWNER_STEP_FORM_MAX } from "../../domain/grants_view/grants_view.ts";
import { browserFamily, countryOf } from "../../domain/owner_grant/alert.ts";
import { base32 } from "../../domain/owner_grant/enrolment.ts";
import { INBOX_CODE_BYTES, inboxCodeFrom, inboxCodeHashInput, inboxCodeMail, inboxFormOf, inboxPurposeOf, typedInboxCode } from "../../domain/owner_grant/inbox_code.ts";
import { type InboxPanel, type InboxProblem, renderAuthenticatorSetup, renderBackupCodes, renderInboxCodeEnded } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { formOf } from "../oauth/link.ts";
import { logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { mailOwner } from "../owner_grant/alert.ts";
import { drawBackupSet, ownerBackupKeyFrom } from "../owner_grant/backup.ts";
import { ownerTotpSealKeyFrom, sealOwnerTotp } from "../owner_grant/sealed.ts";
import { deployFingerprintFor } from "../owner_grant/totp.ts";
import { type Pages, keyedHash } from "../pages.ts";
import { record } from "../safety_log/index.ts";
import { type D1PreparedStatement, type GrantsSession, type OpenHeldRequest, auditStatement, commitHeldRequest, countInboxMail, countInboxTry, endHeldRequest, finishHeldRequest, holdRequest, insertPendingEnrolment, lockdownRead, readHeldRequest, replaceBackupSet } from "../storage/index.ts";
import { type GrantsKit, verifiedOwner } from "./authenticator.ts";
import type { GrantsContext } from "./page.ts";
import { setupQr } from "./qr.ts";
import { hexId, sessionHashOf } from "./session.ts";

/** RFC 4226 R6 asks for at least 128 bits; 160, as the bootstrap draws. */
const SECRET_BYTES = 20;

/** The page's answer while the request is still open: to a code that didn't finish it, or that the mail couldn't be sent. */
export type InboxAnswer = { readonly at: "inbox"; readonly problem: InboxProblem; readonly typed: string } | { readonly at: "inbox"; readonly notice: "unmailed" };

const newCode = () => inboxCodeFrom(crypto.getRandomValues(new Uint8Array(INBOX_CODE_BYTES)));
/** Asking for each Owner proof, in the Audit log. */
const ASKED = Object.freeze({ authenticator: "owner_authenticator_asked", backup_codes: "owner_backup_set_asked" } as const);

/** A request to store, and the code to mail for it. */
export interface InboxRequest {
  readonly purpose: OwnerProof;
  readonly beganWith: RequestBegan;
  /** The code as the mail shows it. */
  readonly shown: string;
  /** For the Owner code's own batch. */
  readonly statements: readonly D1PreparedStatement[];
}

/** Draws a code and builds the request's statements; null when either can't be made. */
export async function newInboxRequest(
  c: GrantsContext,
  p: Pages,
  r: { readonly purpose: OwnerProof; readonly beganWith: RequestBegan; readonly owner: string; readonly sessionHash: string; readonly fingerprint: string; readonly now: number },
): Promise<InboxRequest | null> {
  const id = hexId();
  const code = newCode();
  if (code === null) return null;
  const hold = holdRequest(c.db, { ...r, id, codeHash: await keyedHash(p.key, inboxCodeHashInput(id, code.normal)) });
  const entry = makeAuditEntry({ event: ASKED[r.purpose], subjectId: r.owner });
  const asked = entry.ok ? auditStatement(c.db, entry.value) : null;
  return hold === null || asked === null ? null : { purpose: r.purpose, beganWith: r.beganWith, shown: code.shown, statements: [...hold, asked] };
}

/** Mails the code to the Owner; false when it couldn't be sent. The request stays open either way, so the Owner can ask for it again. */
export async function mailInboxCode(
  request: Request,
  c: GrantsContext,
  p: Pages,
  held: Pick<InboxRequest, "purpose" | "beganWith" | "shown"> & { /** When the Owner code asked. */ readonly askedAt: number; readonly again: boolean },
): Promise<boolean> {
  const read = await lockdownRead(c.db);
  const state = read.ok ? lockdownState(read.value) : null;
  const facts = {
    purpose: held.purpose,
    beganWith: held.beganWith,
    code: held.shown,
    at: held.askedAt,
    again: held.again,
    country: countryOf((request as { cf?: unknown }).cf),
    browser: browserFamily(request.headers.get("user-agent")),
    // When it can't be read the mail says to press it: pressing it twice does no harm.
    lockdownOn: state !== null && state.ok && state.value.kind === "On",
  };
  if (await mailOwner(c.env, c.fermata, (to, from) => inboxCodeMail({ to, from, siteName: p.shell.siteName, environment: c.fermata.environment, facts }))) return true;
  logFermata(c.fermata.log, "grants_inbox_code_mail_failed");
  return false;
}

/** Where a request stands now, by Counterpoint; null when it can't say. */
async function stateOf(c: GrantsContext, open: OpenHeldRequest, now: number): Promise<HeldRequestState | null> {
  const state = heldRequestState(open.row, (await deployFingerprintFor(c.env)) ?? undefined, open.lockdown, now);
  return state.ok ? state.value : null;
}

/** What this session waits to finish, for the connections page: null for nothing. A row Counterpoint doesn't know shows as nothing, so the Owner can start again. */
export async function waitingFor(request: Request, c: GrantsContext, p: Pages, now: number): Promise<Pick<InboxPanel, "purpose" | "beganWith" | "mails"> | null | "failed"> {
  const hash = await sessionHashOf(request, p);
  if (hash === null) return null;
  const open = await readHeldRequest(c.db, hash);
  if (!open.ok) return open.error.code === "invalid" ? null : "failed";
  if (open.value === null || (await stateOf(c, open.value, now)) !== "Open") return null;
  return { purpose: open.value.purpose, beganWith: open.value.beganWith, mails: { used: open.value.mails, most: MAX_INBOX_MAILS } };
}

type Subtle = SubtleCrypto & { timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean };
const encoder = new TextEncoder();
/** Two keyed hashes, 64 hex characters each. */
const same = (a: string, b: string): boolean => a.length === b.length && (crypto.subtle as Subtle).timingSafeEqual(encoder.encode(a), encoder.encode(b));

/** The one refusal, whatever the reason. */
function ended(c: GrantsContext, p: Pages): Response {
  logFermata(c.fermata.log, "grants_inbox_code_refused");
  return new Response(renderInboxCodeEnded(p.shell), { status: 400, headers: pageHeaders(p.config.hsts) });
}

function broken(c: GrantsContext): Response {
  logFermata(c.fermata.log, "grants_inbox_code_failed");
  return unavailableNow();
}

/** What the three routes read first, the same for each: the origin, the verified Owner's session, the form's text (null when it is too long) and this session's open request; or the Response that refuses. */
async function openFor(request: Request, c: GrantsContext, p: Pages, k: GrantsKit, now: number): Promise<Response | { readonly session: GrantsSession; readonly sessionHash: string; readonly held: OpenHeldRequest; readonly body: string | null }> {
  const session = await verifiedOwner(request, c, p, k, now);
  if (session instanceof Response) return session;
  const sessionHash = await sessionHashOf(request, p);
  if (session === null || sessionHash === null) return ended(c, p);
  const body = await formOf(request, OWNER_STEP_FORM_MAX);
  const open = await readHeldRequest(c.db, sessionHash);
  if (!open.ok) return open.error.code === "invalid" ? ended(c, p) : broken(c);
  if (open.value === null) return ended(c, p);
  const state = await stateOf(c, open.value, now);
  if (state === null) return broken(c);
  return state === "Open" ? { session, sessionHash, held: open.value, body } : ended(c, p);
}

/** POST /oauth/grants/inbox-code: the mailed code makes what was asked for, in the session that asked. */
export async function inboxCodeRoute(request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const open = await openFor(request, c, p, k, now);
  if (open instanceof Response) return open;
  const { session, sessionHash, held } = open;
  const owner = session.subjectId;
  const again = (problem: InboxProblem, typed: string) => k.again(request, c, p, session, now, { at: "inbox", problem, typed });
  // Too long to be any code: the request is still open, and the right code still works.
  if (open.body === null) return again({ kind: "shape" }, "");
  const form = inboxFormOf(open.body);
  if (form === null || form.purpose !== held.purpose) return ended(c, p);
  // Asked before the try is counted: without its key no code could make anything.
  const make = await makerOf(c, held.purpose);
  if (make === null) {
    if (held.purpose === "authenticator") {
      logFermata(c.fermata.log, "grants_authenticator_unavailable");
      return k.again(request, c, p, session, now, { at: "authenticator", notice: "unavailable" });
    }
    logFermata(c.fermata.log, "grants_backup_unavailable");
    return unavailableNow();
  }
  // Another kind of code's shape counts no try.
  const normal = typedInboxCode(form.code);
  if (normal === null) return again({ kind: "shape" }, form.code);

  const key = { id: held.id, sessionHash };
  const typedHash = await keyedHash(p.key, inboxCodeHashInput(held.id, normal));
  const counted = await countInboxTry(c.db, key, MAX_INBOX_TRIES);
  if (!counted.ok) return broken(c);
  if (counted.value === null) return ended(c, p);
  const { tries, codeHash } = counted.value;
  const did = inboxTry(tries, same(typedHash, codeHash));
  if (!did.ok) return broken(c);
  if (did.value.kind === "Wrong") return again({ kind: "wrong", left: did.value.left }, form.code);
  if (did.value.kind === "End") {
    if (!(await endHeldRequest(c.db, key, now)).ok) logFermata(c.fermata.log, "grants_inbox_code_failed");
    await k.audit(c, "owner_inbox_code_failed", owner);
    return ended(c, p);
  }

  // What it makes is drawn only now.
  const thing = await make({ owner, sessionHash, held, now });
  const finish = thing === null ? null : finishHeldRequest(c.db, { ...key, codeHash, enrolmentId: thing.enrolmentId, now });
  if (thing === null || finish === null) return broken(c);
  // The safety log first (D-398): if it can't be written nothing is made, and the old codes still work.
  if (thing.facts.length > 0 && !(await record(c.env, c.fermata.log, thing.facts))) return unavailableNow();
  const made = await commitHeldRequest(c.db, [...finish, ...thing.statements]);
  if (!made.ok) return broken(c);
  if (!made.value) {
    // Something ended the request first (a second press, a sign-out, Lockdown), or D1 refused the batch: nothing was made.
    const left = await readHeldRequest(c.db, sessionHash);
    if (!left.ok || (left.value !== null && left.value.id === held.id && (await stateOf(c, left.value, now)) === "Open" && (await verifiedOwner(request, c, p, k, now)) !== null)) return broken(c);
    return ended(c, p);
  }
  logFermata(c.fermata.log, thing.made);
  if (held.purpose === "backup_codes") k.alert(request, c, p, session, now)("backup_set_made");
  return new Response(thing.page(p), { status: 200, headers: pageHeaders(p.config.hsts) });
}

/** What a right code makes: its statements for the request's own batch, what the safety log must hold first, and the page that shows it once. */
interface Thing {
  readonly enrolmentId: string | null;
  readonly statements: readonly D1PreparedStatement[];
  readonly facts: Parameters<typeof record>[2];
  readonly made: "grants_authenticator_started" | "grants_backup_made";
  readonly page: (p: Pages) => string;
}

type Maker = (m: { readonly owner: string; readonly sessionHash: string; readonly held: OpenHeldRequest; readonly now: number }) => Promise<Thing | null>;

/** How each Owner proof is made, by name; null when its key is missing. */
async function makerOf(c: GrantsContext, purpose: OwnerProof): Promise<Maker | null> {
  switch (purpose) {
    case "authenticator": {
      const key = await ownerTotpSealKeyFrom(c.env);
      return key === null ? null : (m) => newEnrolment(c, key, m);
    }
    case "backup_codes": {
      const key = await ownerBackupKeyFrom(c.env);
      return key === null ? null : (m) => newBackupSet(c, key, m);
    }
  }
}

/** A Pending enrolment and its secret. It records the deploy secret of step 1, so a reset since then outranks it (D-374 rule 4). */
async function newEnrolment(c: GrantsContext, sealKey: CryptoKey, m: Parameters<Maker>[0]): Promise<Thing | null> {
  const enrolmentId = hexId();
  const secret = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  const sealed = await sealOwnerTotp(sealKey, secret, { owner: m.owner, enrolmentId });
  const insert = insertPendingEnrolment(c.db, { enrolmentId, owner: m.owner, sessionRef: m.sessionHash, beganWith: m.held.beganWith, sealed: sealed.sealed, iv: sealed.iv, replacesFp: m.held.row.fingerprint, now: m.now });
  if (insert === null) return null;
  const text = base32(secret);
  return { enrolmentId, statements: [insert], facts: [], made: "grants_authenticator_started", page: (p) => renderAuthenticatorSetup({ ...p.shell, secret: text, qr: setupQr(p.shell.siteName, text) }) };
}

/** A new backup set in place of the live one (FER-0008 PR 4, D-36). */
async function newBackupSet(c: GrantsContext, backupKey: CryptoKey, m: Parameters<Maker>[0]): Promise<Thing | null> {
  const drawn = await drawBackupSet(c.db, backupKey);
  if (!drawn.ok || drawn.value === null) return null;
  const codes = drawn.value.shown;
  const setId = hexId();
  const replace = replaceBackupSet(c.db, { owner: m.owner, setId, hashes: drawn.value.hashes, now: m.now });
  const entry = makeAuditEntry({ event: "owner_backup_set_made", subjectId: m.owner });
  const recorded = entry.ok ? auditStatement(c.db, entry.value) : null;
  if (replace === null || recorded === null) return null;
  return { enrolmentId: null, statements: [...replace, recorded], facts: [{ kind: "backup-set", at: m.now, id: setId }], made: "grants_backup_made", page: (p) => renderBackupCodes({ ...p.shell, codes }) };
}

/** POST /oauth/grants/inbox-code/again: another mail for the open request, with a new code and no new Owner code. Its ten minutes and its tries go on as they were. */
export async function inboxCodeAgainRoute(request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const open = await openFor(request, c, p, k, now);
  if (open instanceof Response) return open;
  const { session, sessionHash, held } = open;
  if (inboxPurposeOf(open.body ?? "") !== held.purpose) return ended(c, p);
  const code = newCode();
  if (code === null) return broken(c);
  // Counted, and the older code's hash gone, before the mail goes: only the newest mail's code works.
  const counted = await countInboxMail(c.db, { id: held.id, sessionHash }, await keyedHash(p.key, inboxCodeHashInput(held.id, code.normal)), MAX_INBOX_MAILS);
  if (!counted.ok) return broken(c);
  // No mail is left, or the request ended meanwhile: the page shows which.
  if (!counted.value) return k.seeOther(GRANTS_PATH);
  logFermata(c.fermata.log, "grants_inbox_code_again");
  if (!(await mailInboxCode(request, c, p, { purpose: held.purpose, beganWith: held.beganWith, shown: code.shown, askedAt: held.row.createdAt, again: true }))) return k.again(request, c, p, session, now, { at: "inbox", notice: "unmailed" });
  return k.seeOther(GRANTS_PATH);
}

/** POST /oauth/grants/inbox-code/cancel: the open request ends, and nothing is made. */
export async function inboxCodeCancelRoute(request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const open = await openFor(request, c, p, k, now);
  if (open instanceof Response) return open;
  if (inboxPurposeOf(open.body ?? "") !== open.held.purpose) return ended(c, p);
  const did = await endHeldRequest(c.db, { id: open.held.id, sessionHash: open.sessionHash }, now);
  if (!did.ok) return broken(c);
  // Another press finished or ended it first, so this one can't say it was cancelled.
  if (!did.value) return ended(c, p);
  logFermata(c.fermata.log, "grants_inbox_code_cancelled");
  return k.seeOther(`${GRANTS_PATH}?inbox=cancelled`);
}
