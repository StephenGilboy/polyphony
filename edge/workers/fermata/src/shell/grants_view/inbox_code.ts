// The Inbox code in the shell (FER-0019, D-441). A right Owner code that
// would make an Owner proof only makes a Held owner request, and mails a code
// for it. This is where that code is typed: the same origin, the Grants
// session that asked, the purpose the form showed. The order matters: read the
// request, ask Counterpoint whether it is open, count the try, ask what the
// try does, and only then make the thing, in one batch with using the request
// up. Every refusal but a wrong code with tries left is the same page. No
// address, log line or Audit entry holds the code, and the mail holds no link.
import { type HeldRequestState, MAX_INBOX_TRIES, type OwnerProof, type RequestBegan, heldRequestState, inboxTry, lockdownState } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { OWNER_STEP_FORM_MAX } from "../../domain/grants_view/grants_view.ts";
import { browserFamily, countryOf } from "../../domain/owner_grant/alert.ts";
import { base32 } from "../../domain/owner_grant/enrolment.ts";
import { INBOX_CODE_BYTES, inboxCodeFrom, inboxCodeHashInput, inboxCodeMail, inboxFormOf, typedInboxCode } from "../../domain/owner_grant/inbox_code.ts";
import { type InboxProblem, renderAuthenticatorSetup, renderInboxCodeEnded } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { formOf } from "../oauth/link.ts";
import { logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import { mailOwner } from "../owner_grant/alert.ts";
import { ownerTotpSealKeyFrom, sealOwnerTotp } from "../owner_grant/sealed.ts";
import { deployFingerprintFor } from "../owner_grant/totp.ts";
import { type Pages, keyedHash } from "../pages.ts";
import { type D1PreparedStatement, type OpenHeldRequest, auditStatement, commitHeldRequest, countInboxTry, endHeldRequest, finishHeldRequest, holdRequest, insertPendingEnrolment, lockdownRead, readHeldRequest } from "../storage/index.ts";
import { type GrantsKit, verifiedOwner } from "./authenticator.ts";
import type { GrantsContext } from "./page.ts";
import { setupQr } from "./qr.ts";
import { hexId, sessionHashOf } from "./session.ts";

/** RFC 4226 R6 asks for at least 128 bits; 160, as the bootstrap draws. */
const SECRET_BYTES = 20;

/** The page's answer to a code that didn't finish the request and left it open. */
export type InboxAnswer = { readonly at: "inbox"; readonly problem: InboxProblem; readonly typed: string };

/** A request to store, and the code to mail for it. */
export interface InboxRequest {
  readonly id: string;
  readonly sessionHash: string;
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
  const code = inboxCodeFrom(crypto.getRandomValues(new Uint8Array(INBOX_CODE_BYTES)));
  if (code === null) return null;
  const hold = holdRequest(c.db, { ...r, id, codeHash: await keyedHash(p.key, inboxCodeHashInput(id, code.normal)) });
  const entry = r.purpose === "authenticator" ? makeAuditEntry({ event: "owner_authenticator_asked", subjectId: r.owner }) : null;
  const asked = entry !== null && entry.ok ? auditStatement(c.db, entry.value) : null;
  return hold === null || asked === null ? null : { id, sessionHash: r.sessionHash, purpose: r.purpose, beganWith: r.beganWith, shown: code.shown, statements: [...hold, asked] };
}

/** Mails the code to the Owner; false when it couldn't be sent, and then the request is over, since nobody will have its code. */
export async function mailInboxCode(request: Request, c: GrantsContext, p: Pages, held: InboxRequest, now: number): Promise<boolean> {
  const read = await lockdownRead(c.db);
  const state = read.ok ? lockdownState(read.value) : null;
  const facts = {
    purpose: held.purpose,
    beganWith: held.beganWith,
    code: held.shown,
    at: now,
    country: countryOf((request as { cf?: unknown }).cf),
    browser: browserFamily(request.headers.get("user-agent")),
    // When it can't be read the mail says to press it: pressing it twice does no harm.
    lockdownOn: state !== null && state.ok && state.value.kind === "On",
  };
  if (await mailOwner(c.env, c.fermata, (to, from) => inboxCodeMail({ to, from, siteName: p.shell.siteName, environment: c.fermata.environment, facts }))) return true;
  logFermata(c.fermata.log, "grants_inbox_code_mail_failed");
  if (!(await endHeldRequest(c.db, held, now)).ok) logFermata(c.fermata.log, "grants_inbox_code_failed");
  return false;
}

/** Where a request stands now, by Counterpoint; null when it can't say. */
async function stateOf(c: GrantsContext, open: OpenHeldRequest, now: number): Promise<HeldRequestState | null> {
  const state = heldRequestState(open.row, (await deployFingerprintFor(c.env)) ?? undefined, open.lockdown, now);
  return state.ok ? state.value : null;
}

/** What this session waits to finish, for the connections page: null for nothing. A row Counterpoint doesn't know shows as nothing, so the Owner can start again. */
export async function waitingFor(request: Request, c: GrantsContext, p: Pages, now: number): Promise<{ readonly purpose: OwnerProof; readonly beganWith: RequestBegan } | null | "failed"> {
  const hash = await sessionHashOf(request, p);
  if (hash === null) return null;
  const open = await readHeldRequest(c.db, hash);
  if (!open.ok) return open.error.code === "invalid" ? null : "failed";
  if (open.value === null || (await stateOf(c, open.value, now)) !== "Open") return null;
  return { purpose: open.value.purpose, beganWith: open.value.beganWith };
}

type Subtle = SubtleCrypto & { timingSafeEqual(a: ArrayBufferView, b: ArrayBufferView): boolean };
const encoder = new TextEncoder();
/** Two keyed hashes, 64 hex characters each. */
const same = (a: string, b: string): boolean => a.length === b.length && (crypto.subtle as Subtle).timingSafeEqual(encoder.encode(a), encoder.encode(b));

/** POST /oauth/grants/inbox-code: the mailed code makes what was asked for, in the session that asked. */
export async function inboxCodeRoute(request: Request, c: GrantsContext, p: Pages, k: GrantsKit): Promise<Response> {
  const now = k.now();
  const ended = () => {
    logFermata(c.fermata.log, "grants_inbox_code_refused");
    return new Response(renderInboxCodeEnded(p.shell), { status: 400, headers: pageHeaders(p.config.hsts) });
  };
  const broken = () => {
    logFermata(c.fermata.log, "grants_inbox_code_failed");
    return unavailableNow();
  };
  const session = await verifiedOwner(request, c, p, k, now);
  if (session instanceof Response) return session;
  const sessionHash = await sessionHashOf(request, p);
  if (session === null || sessionHash === null) return ended();
  const owner = session.subjectId;
  const form = inboxFormOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
  const open = await readHeldRequest(c.db, sessionHash);
  if (!open.ok) return open.error.code === "invalid" ? ended() : broken();
  const held = open.value;
  // Only a new authenticator is made here yet; backup codes come with FER-0019's PR 3.
  if (form === null || held === null || form.purpose !== held.purpose || held.purpose !== "authenticator") return ended();
  const state = await stateOf(c, held, now);
  if (state === null) return broken();
  if (state !== "Open") return ended();
  // Asked before the try is counted: without the seal key no code could make anything.
  const sealKey = await ownerTotpSealKeyFrom(c.env);
  if (sealKey === null) {
    logFermata(c.fermata.log, "grants_authenticator_unavailable");
    return k.again(request, c, p, session, now, { at: "authenticator", notice: "unavailable" });
  }
  // Another kind of code's shape counts no try.
  const normal = typedInboxCode(form.code);
  if (normal === null) return k.again(request, c, p, session, now, { at: "inbox", problem: { kind: "shape" }, typed: form.code });

  const key = { id: held.id, sessionHash };
  const typedHash = await keyedHash(p.key, inboxCodeHashInput(held.id, normal));
  const counted = await countInboxTry(c.db, key, MAX_INBOX_TRIES);
  if (!counted.ok) return broken();
  if (counted.value === null) return ended();
  const { tries, codeHash } = counted.value;
  const did = inboxTry(tries, same(typedHash, codeHash));
  if (!did.ok) return broken();
  if (did.value.kind === "Wrong") return k.again(request, c, p, session, now, { at: "inbox", problem: { kind: "wrong", left: did.value.left }, typed: form.code });
  if (did.value.kind === "End") {
    if (!(await endHeldRequest(c.db, key, now)).ok) logFermata(c.fermata.log, "grants_inbox_code_failed");
    await k.audit(c, "owner_inbox_code_failed", owner);
    return ended();
  }

  // The secret is drawn only now, and it records the deploy secret of step 1, so a reset since then outranks it (D-374 rule 4).
  const enrolmentId = hexId();
  const secret = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  const sealed = await sealOwnerTotp(sealKey, secret, { owner, enrolmentId });
  const insert = insertPendingEnrolment(c.db, { enrolmentId, owner, sessionRef: sessionHash, beganWith: held.beganWith, sealed: sealed.sealed, iv: sealed.iv, replacesFp: held.row.fingerprint, now });
  const finish = finishHeldRequest(c.db, { ...key, codeHash, enrolmentId, now });
  if (insert === null || finish === null) return broken();
  const made = await commitHeldRequest(c.db, [...finish, insert]);
  if (!made.ok) return broken();
  if (!made.value) {
    // Something ended the request first (a second press, a sign-out, Lockdown), or D1 refused the batch: nothing was made.
    const left = await readHeldRequest(c.db, sessionHash);
    if (!left.ok || (left.value !== null && left.value.id === held.id && (await stateOf(c, left.value, now)) === "Open" && (await verifiedOwner(request, c, p, k, now)) !== null)) return broken();
    return ended();
  }
  logFermata(c.fermata.log, "grants_authenticator_started");
  const text = base32(secret);
  return new Response(renderAuthenticatorSetup({ ...p.shell, secret: text, qr: setupQr(p.shell.siteName, text) }), { status: 200, headers: pageHeaders(p.config.hsts) });
}
