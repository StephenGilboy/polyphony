// The Grants page (FER-0005, D-325): /oauth/grants and its sign-out. With
// a live Grants session, GET lists the session Subject's Grants from the
// OAuth library, the Audit log and Last used, and writes `expired` for a
// record read past its Grant's expiry (D-255). Without one, GET and POST
// are the email form that mails a Grants link (the sign-in form's
// machinery, one budget for both kinds). Sign-out is a same-origin POST
// that deletes the session's row and clears the cookie. Revoke (PR 3b) is
// a same-origin POST that ends one of the session Subject's own active
// Grants: its end entry first (what makes Cadence refuse, D-255), then the
// library's record and tokens.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { OWNER_SESSION_SECS, forgetAllowed, lockdownMark, lockdownState, switchLockdown } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import {
  GRANTS_LIST_MAX,
  GRANTS_PATH,
  type LibraryGrant,
  OWNER_STEP_FORM_MAX,
  OWNER_VIEW_SUBJECTS_MAX,
  REVOKE_FORM_MAX,
  type SubjectGrants,
  grantsSessionClear,
  grantsSessionCookie,
  grantsSessionHashInput,
  grantsStatus,
  grantsView,
  lockdownFormOf,
  forgetStatus,
  lockdownStatus,
  ownerStepCodeOf,
  revokeFormOf,
} from "../../domain/grants_view/grants_view.ts";
import { carriesOwnerCookie, ownerSessionClear, ownerSessionCookie, ownerSessionHashInput } from "../../domain/grants_view/owner_session.ts";
import { tokenScopes } from "../../domain/oauth/index.ts";
import { grantsSessionIsOwner } from "../../domain/owner_grant/code.ts";
import { type AuthenticatorPanel, type BackupPanel, type InboxPanel, type LockdownPanel, type OwnerPagesPanel, type OwnerSection, type OwnerStepError, renderBackupCodes, renderGrants, renderGrantsCheckInbox, renderGrantsSignIn } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { sameOrigin } from "../../domain/sign_in/links.ts";
import {
  type D1PreparedStatement,
  type GrantsSession,
  appendAudit,
  auditStatement,
  commitOwnerCode,
  endBrowserSessions,
  grantEnded,
  grantsHistory,
  insertGrantsLinkUnderLimit,
  lastUsedOf,
  lockdownRead,
  lockdownSwitch,
  ownerVerifiedSession,
  readGrantsSession,
  startOwnerSession,
  replaceBackupSet,
  subjectsWithEmail,
  unspentBackupCodes,
} from "../storage/index.ts";
import { alertOwner } from "../owner_grant/alert.ts";
import { alertLockdown } from "../lockdown/alert.ts";
import { revokeAll } from "../lockdown/revoke_all.ts";
import { drawBackupSet, ownerBackupKeyFrom } from "../owner_grant/backup.ts";
import { checkOwnerCode } from "../owner_grant/check.ts";
import { authenticatorSource, ownerTotpKeyFor } from "../owner_grant/totp.ts";
import { writeEnd } from "../oauth/ends.ts";
import { formOf } from "../oauth/link.ts";
import { type Pages, keyedHash, pagesFor } from "../pages.ts";
import { logFermata } from "../oauth/log.ts";
import { record, refill, spendFacts } from "../safety_log/index.ts";
import { unavailableNow } from "../oauth/respond.ts";
import type { SignInContext } from "../oauth/sign_in/index.ts";
import { type EmailSignInDeps, type LinkRequestSpec, defaultDeps, requestLink } from "../oauth/sign_in/email.ts";
import { type AuthenticatorAnswer, type GrantsKit, confirmEnrolmentRoute, startEnrolment } from "./authenticator.ts";
import { type InboxAnswer, inboxCodeRoute, waitingFor } from "./inbox_code.ts";
import { forgetMe } from "./forget.ts";
import { ownerSessionHashOf, ownerSessionLive } from "./owner_session.ts";
import { hexId, sessionHashOf, sessionOf } from "./session.ts";

export type GrantsContext = SignInContext & { readonly api: OAuthHelpers };

const GRANTS_SPEC: LinkRequestSpec = {
  purpose: "grants",
  action: GRANTS_PATH,
  renderForm: renderGrantsSignIn,
  renderSent: renderGrantsCheckInbox,
  insert: insertGrantsLinkUnderLimit,
};

const refusedCrossSite = () => new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
const seeOther = (location: string, ...cookies: readonly string[]) => {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
};

/** The Grants page's handlers. Production's deps are the sign-in form's; tests pass a fake siteverify. */
export function grantsPage(deps: EmailSignInDeps = defaultDeps()) {
  const kit: GrantsKit = {
    now: () => deps.now(),
    again: (request, c, p, session, now, answer) => list(request, c, p, session, now, answer),
    alert: (request, c, p, session, now) => ownerAlert(request, c, p, session, now),
    audit,
    guessId: hexId,
    refusedCrossSite,
    seeOther: (location) => seeOther(location),
  };
  return Object.freeze({
    /** A new authenticator (FER-0012): see authenticator.ts. */
    async startAuthenticator(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      return p === null ? unavailableNow() : startEnrolment(request, c, p, kit);
    },

    /** Its confirm (FER-0012): see authenticator.ts. */
    async confirmAuthenticator(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      return p === null ? unavailableNow() : confirmEnrolmentRoute(request, c, p, kit);
    },

    /** The mailed code for a new authenticator (FER-0019): see inbox_code.ts. */
    async inboxCode(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      return p === null ? unavailableNow() : inboxCodeRoute(request, c, p, kit);
    },

    async page(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method === "GET") {
        const session = await sessionOf(request, p, c.db, deps.now(), c.fermata.lifetimes.sign_in_link);
        if (session === "failed") {
          logFermata(c.fermata.log, "grants_session_read_failed");
          return unavailableNow();
        }
        if (session !== null) return list(request, c, p, session, deps.now());
      }
      // The Grants session is the shorter one: with it gone, the Owner can still sign out of their own pages here (FER-0013).
      const live = await ownerSessionLive(ownerAsk(request, c, p, deps.now()));
      if (live === "failed") return unavailableNow();
      return requestLink(request, c, deps, live ? { ...GRANTS_SPEC, renderForm: (m) => renderGrantsSignIn({ ...m, ownerSession: true }) } : GRANTS_SPEC);
    },

    async signOut(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const cookie = request.headers.get("cookie");
      // Whatever the switch says: an Owner session that is there ends, so none comes back when it is turned on again (FER-0013).
      const gone = await endBrowserSessions(c.db, { grants: await sessionHashOf(request, p), owner: await ownerSessionHashOf(cookie, p) });
      if (!gone.ok) {
        logFermata(c.fermata.log, "grants_sign_out_failed");
        return unavailableNow();
      }
      return seeOther(GRANTS_PATH, grantsSessionClear(), ...(carriesOwnerCookie(cookie) ? [ownerSessionClear()] : []));
    },

    async revoke(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const session = await sessionOf(request, p, c.db, deps.now(), c.fermata.lifetimes.sign_in_link);
      if (session === "failed") {
        logFermata(c.fermata.log, "grants_session_read_failed");
        return unavailableNow();
      }
      if (session === null) return seeOther(GRANTS_PATH);
      const grantId = revokeFormOf((await formOf(request, REVOKE_FORM_MAX)) ?? "")?.grantId ?? null;
      const own = await revokeOwn(c, session.subjectId, grantId);
      // Another Subject's Grant only for the verified Owner (D-326), and only one the Owner's view lists.
      if (own !== NOTHING || grantId === null || !session.ownerVerified || !grantsSessionIsOwner(session.subjectId, c.fermata.ownerSubjectId)) return seeOther(`${GRANTS_PATH}?${own}`);
      return seeOther(`${GRANTS_PATH}?${await revokeAsOwner(c, session.subjectId, grantId)}`);
    },

    /**
     * The Owner's code step (D-326): same origin, a live session whose
     * Subject Counterpoint says is the Owner, and the TOTP secret
     * configured, all before checkOwnerCode, so nothing else spends the
     * Owner's hourly budget. A release replaces the session in the step's
     * own batch, and the same batch starts the Owner session unless
     * the switch is off or Lockdown is on (FER-0013, D-426); anything else
     * answers the page with the error. A session already verified takes the
     * step again only to start an Owner session it could have now and hasn't.
     * A backup code that loses to a sign-out stays unspent here, but its
     * safety log entry is written already (D-398): a restore counts it as
     * spent, which errs on the safe side.
     */
    async ownerStep(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const now = deps.now();
      const linkLifetime = c.fermata.lifetimes.sign_in_link;
      const oldHash = await sessionHashOf(request, p);
      const read = oldHash === null ? null : await readGrantsSession(c.db, oldHash, now, linkLifetime);
      if (read !== null && !read.ok) {
        logFermata(c.fermata.log, "grants_session_read_failed");
        return unavailableNow();
      }
      const session = read?.value ?? null;
      const key = await ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId);
      if (oldHash === null || session === null || key === null || !grantsSessionIsOwner(session.subjectId, c.fermata.ownerSubjectId)) return seeOther(GRANTS_PATH);
      if (session.ownerVerified) {
        const live = c.fermata.ownerPages ? await ownerSessionLive(ownerAsk(request, c, p, now)) : true;
        if (live === "failed") return unavailableNow();
        if (live) return seeOther(GRANTS_PATH);
      }
      // Read before the code, so a Lockdown pressed after this leaves the new session with an old mark, which never works.
      const lockdown = c.fermata.ownerPages ? await lockdownRead(c.db) : null;
      if (lockdown !== null && !lockdown.ok) {
        logFermata(c.fermata.log, "lockdown_read_failed");
        return unavailableNow();
      }
      const marked = lockdown === null ? null : lockdownMark(lockdown.value);
      const mark = marked !== null && marked.ok ? marked.value : null;
      if (session.ownerVerified && mark === null) return seeOther(GRANTS_PATH);

      const typed = ownerStepCodeOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
      const guessId = hexId();
      const owner = session.subjectId;
      const outcome = await checkOwnerCode(c.db, { use: "owner_step", key, backupKey: await ownerBackupKeyFrom(c.env), owner, code: typed, now, guessId });
      if (outcome.kind === "failed") return unavailableNow();
      const again = (error: OwnerStepError) => list(request, c, p, session, now, { at: "step", error, typed });
      const alert = ownerAlert(request, c, p, session, now);
      // A spent backup code entered again is mailed at once (FER-0008, D-36), beside any lockout entry.
      if ((outcome.kind === "Refuse" || outcome.kind === "Deny") && outcome.spentReuse) alert("backup_spent_reuse");
      if (outcome.kind === "Refuse") return again("refused");
      if (outcome.kind === "Locked") {
        alert("locked");
        return again("locked");
      }
      if (outcome.kind === "Deny") {
        await audit(c, "owner_view_denied", owner);
        logFermata(c.fermata.log, "grants_owner_denied");
        alert("denied");
        return again("locked");
      }
      if (outcome.kind !== "Release") return unavailableNow();

      if (!(await record(c.env, c.fermata.log, spendFacts(outcome.spend, guessId)))) return unavailableNow();
      const id = deps.random();
      const newHash = await keyedHash(p.key, grantsSessionHashInput(id));
      const replace = ownerVerifiedSession(c.db, oldHash, newHash, session.ownerVerified ? "verified" : "unverified");
      const starts = mark === null ? null : await ownerSessionStart(request, c, p, { id: deps.random(), grantsHash: newHash, owner, now, mark });
      const committed = replace === null || starts === "failed" ? null : await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, [...replace, ...(starts?.statements ?? [])]);
      if (starts === "failed" || committed === null || !committed.ok) {
        logFermata(c.fermata.log, "grants_owner_step_failed");
        return unavailableNow();
      }
      if (!committed.value) {
        if (starts !== null) {
          // Starting an Owner session needs the Grants session it began from. If that is gone, a sign-out or a second press got there first:
          // the code was right and isn't spent. No cookie is cleared, so a press that won keeps the session it made.
          const left = await readGrantsSession(c.db, oldHash, now, linkLifetime);
          if (!left.ok) {
            logFermata(c.fermata.log, "grants_session_read_failed");
            return unavailableNow();
          }
          if (left.value === null) {
            logFermata(c.fermata.log, "grants_owner_step_lost");
            return seeOther(GRANTS_PATH);
          }
        }
        // A racing code took this step: this guess stays counted, and the Audit log says so.
        await audit(c, "owner_totp_failed", owner);
        return again("refused");
      }
      if ("backup" in outcome.spend) {
        await audit(c, "owner_backup_code_used", owner);
        alert("backup_used");
      }
      const replaced = await readGrantsSession(c.db, newHash, now, linkLifetime);
      // Signed out meanwhile: the step is spent and there is no session to raise.
      if (!replaced.ok || replaced.value === null) return seeOther(GRANTS_PATH, grantsSessionClear());
      // Starting later, the view was verified before: owner_session_started, in the batch, is what happened.
      if (!session.ownerVerified) {
        await audit(c, "owner_view_verified", owner);
        logFermata(c.fermata.log, "grants_owner_verified");
      }
      return seeOther(GRANTS_PATH, grantsSessionCookie(id, linkLifetime), ...(starts === null ? [] : [starts.cookie]));
    },

    /**
     * A new backup set (FER-0008 PR 4, D-36): same origin, a live session
     * whose Subject Counterpoint says is the Owner, verified at the step, and
     * both keys; the set is drawn and its statements built before
     * checkOwnerCode, so nothing else spends the hourly budget. A release
     * replaces the live set in the code's own batch and shows the codes once.
     */
    async makeBackupSet(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const now = deps.now();
      const session = await sessionOf(request, p, c.db, now, c.fermata.lifetimes.sign_in_link);
      if (session === "failed") {
        logFermata(c.fermata.log, "grants_session_read_failed");
        return unavailableNow();
      }
      const key = await ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId);
      if (session === null || !session.ownerVerified || key === null || !grantsSessionIsOwner(session.subjectId, c.fermata.ownerSubjectId)) return seeOther(GRANTS_PATH);
      const owner = session.subjectId;
      const backupKey = await ownerBackupKeyFrom(c.env);
      if (backupKey === null) {
        logFermata(c.fermata.log, "grants_backup_unavailable");
        return unavailableNow();
      }
      const drawn = await drawBackupSet(c.db, backupKey);
      const entry = makeAuditEntry({ event: "owner_backup_set_made", subjectId: owner });
      const made = entry.ok ? auditStatement(c.db, entry.value) : null;
      const setId = hexId();
      const replace = drawn.ok && drawn.value !== null ? replaceBackupSet(c.db, { owner, setId, hashes: drawn.value.hashes, now }) : null;
      if (!drawn.ok || drawn.value === null || replace === null || made === null) {
        logFermata(c.fermata.log, "grants_backup_failed");
        return unavailableNow();
      }

      const typed = ownerStepCodeOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
      const guessId = hexId();
      const outcome = await checkOwnerCode(c.db, { use: "new_backup_codes", key, backupKey, owner, code: typed, now, guessId });
      if (outcome.kind === "failed") return unavailableNow();
      const again = (error: OwnerStepError) => list(request, c, p, session, now, { at: "backup", error, typed });
      const alert = ownerAlert(request, c, p, session, now);
      if ((outcome.kind === "Refuse" || outcome.kind === "Deny") && outcome.spentReuse) alert("backup_spent_reuse");
      if (outcome.kind === "Refuse") return again("refused");
      if (outcome.kind === "Locked") {
        alert("locked");
        return again("locked");
      }
      if (outcome.kind === "Deny") {
        await audit(c, "owner_view_denied", owner);
        logFermata(c.fermata.log, "grants_owner_denied");
        alert("denied");
        return again("locked");
      }
      // Until PR 3 of FER-0019 sends new backup codes through a Held owner request too, they are made here with the Owner code alone.
      if (outcome.kind !== "Held") return unavailableNow();

      if (!(await record(c.env, c.fermata.log, [...spendFacts(outcome.spend, guessId), { kind: "backup-set", at: now, id: setId }]))) return unavailableNow();
      const committed = await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, [...replace, made]);
      if (!committed.ok || !committed.value) {
        // A racing code took this step, or D1 refused the batch: nothing changed, the old set still works, and this guess stays counted.
        if (committed.ok) await audit(c, "owner_totp_failed", owner);
        logFermata(c.fermata.log, "grants_backup_failed");
        return unavailableNow();
      }
      if ("backup" in outcome.spend) {
        await audit(c, "owner_backup_code_used", owner);
        alert("backup_used");
      }
      alert("backup_set_made");
      logFermata(c.fermata.log, "grants_backup_made");
      return new Response(renderBackupCodes({ ...p.shell, codes: drawn.value.shown }), { status: 200, headers: pageHeaders(p.config.hsts) });
    },

    /** Forget me (FER-0010): see forget.ts. */
    forget(request: Request, c: GrantsContext): Promise<Response> {
      return forgetMe(request, c, deps.now());
    },

    /**
     * The panic button and the clear (FER-0009 PR 5a, D-37): the verified
     * Owner's form, one more Owner code. Counterpoint decides first whether
     * the switch would change anything; one that wouldn't spends no code.
     * A code that releases commits the Lockdown row, its Audit entry and a
     * press's ends in the batch with its own spend.
     */
    async lockdown(request: Request, c: GrantsContext): Promise<Response> {
      const p = await pagesFor(c.env);
      if (p === null) return unavailableNow();
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
      const url = new URL(request.url);
      if (!sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
        logFermata(c.fermata.log, "grants_cross_site");
        return refusedCrossSite();
      }
      const now = deps.now();
      const session = await sessionOf(request, p, c.db, now, c.fermata.lifetimes.sign_in_link);
      if (session === "failed") {
        logFermata(c.fermata.log, "grants_session_read_failed");
        return unavailableNow();
      }
      const key = await ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId);
      if (session === null || !session.ownerVerified || key === null || !grantsSessionIsOwner(session.subjectId, c.fermata.ownerSubjectId)) return seeOther(GRANTS_PATH);
      const owner = session.subjectId;
      const form = lockdownFormOf((await formOf(request, OWNER_STEP_FORM_MAX)) ?? "");
      if (form === null) return seeOther(GRANTS_PATH);
      const read = await lockdownRead(c.db);
      const decided = read.ok ? switchLockdown(read.value, form.on) : null;
      if (decided === null || !decided.ok) {
        logFermata(c.fermata.log, "lockdown_read_failed");
        return unavailableNow();
      }
      if (decided.value === "Unchanged") return seeOther(`${GRANTS_PATH}?lockdown=unchanged`);
      const entry = makeAuditEntry({ event: form.on ? "lockdown_on" : "lockdown_off", subjectId: owner });
      const recorded = entry.ok ? auditStatement(c.db, entry.value) : null;
      if (recorded === null) {
        logFermata(c.fermata.log, "lockdown_switch_failed");
        return unavailableNow();
      }

      const guessId = hexId();
      const outcome = await checkOwnerCode(c.db, { use: "switch_lockdown", key, backupKey: await ownerBackupKeyFrom(c.env), owner, code: form.code, now, guessId });
      if (outcome.kind === "failed") return unavailableNow();
      const again = (error: OwnerStepError) => list(request, c, p, session, now, { at: "lockdown", error, typed: form.code });
      const alert = ownerAlert(request, c, p, session, now);
      if ((outcome.kind === "Refuse" || outcome.kind === "Deny") && outcome.spentReuse) alert("backup_spent_reuse");
      if (outcome.kind === "Refuse") return again("refused");
      if (outcome.kind === "Locked") {
        alert("locked");
        return again("locked");
      }
      if (outcome.kind === "Deny") {
        await audit(c, "owner_view_denied", owner);
        logFermata(c.fermata.log, "grants_owner_denied");
        alert("denied");
        return again("locked");
      }
      if (outcome.kind !== "Release") return unavailableNow();

      // A press waits for nothing: what it spent is logged after it, with the switch itself.
      if (!form.on && !(await record(c.env, c.fermata.log, spendFacts(outcome.spend, guessId)))) return unavailableNow();
      const committed = await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, [...lockdownSwitch(c.db, form.on, now), recorded]);
      if (!committed.ok || !committed.value) {
        // A racing code took this step, a racing switch got there first, or D1 refused the batch: nothing changed and this guess stays counted.
        if (committed.ok) await audit(c, "owner_totp_failed", owner);
        logFermata(c.fermata.log, "lockdown_switch_failed");
        return unavailableNow();
      }
      if ("backup" in outcome.spend) {
        await audit(c, "owner_backup_code_used", owner);
        alert("backup_used");
      }
      logFermata(c.fermata.log, form.on ? "lockdown_pressed" : "lockdown_cleared");
      // After the answer: the Owner's mail, the safety log's entries, and on a press every Grant revoked as a record (the
      // cutoff already refuses them). The mail starts first and never waits behind revoke-all.
      c.waitUntil(Promise.allSettled([alertLockdown(c.env, c.fermata, c.db, now), refill(c.env, c.fermata.log, c.db, now), form.on ? revokeAll(c.db, c.api, c.fermata.log) : Promise.resolve()]));
      return seeOther(`${GRANTS_PATH}?lockdown=${form.on ? "on" : "off"}`);
    },
  });
}

/** What the Owner session's rule needs from this request. */
const ownerAsk = (request: Request, c: GrantsContext, pages: Pages, now: number) => ({ cookie: request.headers.get("cookie"), pages, db: c.db, fermata: c.fermata, now });

/** A new Owner session's statements, its Audit entry among them, for the code's own batch, and its cookie. */
async function ownerSessionStart(
  request: Request,
  c: GrantsContext,
  p: Pages,
  s: { readonly id: string; readonly grantsHash: string; readonly owner: string; readonly now: number; readonly mark: number },
): Promise<{ readonly statements: readonly D1PreparedStatement[]; readonly cookie: string } | "failed"> {
  const [hash, replaces] = [await keyedHash(p.key, ownerSessionHashInput(s.id)), await ownerSessionHashOf(request.headers.get("cookie"), p)];
  const start = startOwnerSession(c.db, { hash, grantsHash: s.grantsHash, owner: s.owner, now: s.now, mark: s.mark, replaces });
  const entry = makeAuditEntry({ event: "owner_session_started", subjectId: s.owner });
  const recorded = entry.ok ? auditStatement(c.db, entry.value) : null;
  return start === null || recorded === null ? "failed" : { statements: [...start, recorded], cookie: ownerSessionCookie(s.id) };
}

/** What the page says about the Owner's own pages; undefined while the switch is off, null when a read failed (logged). */
async function ownerPagesPanel(request: Request, c: GrantsContext, p: Pages, now: number): Promise<OwnerPagesPanel | undefined | null> {
  if (!c.fermata.ownerPages) return undefined;
  const [live, lockdown] = await Promise.all([ownerSessionLive(ownerAsk(request, c, p, now)), lockdownRead(c.db)]);
  if (live === "failed") return null;
  if (!lockdown.ok) {
    logFermata(c.fermata.log, "lockdown_read_failed");
    return null;
  }
  const mark = lockdownMark(lockdown.value);
  return { state: live ? "signed_in" : mark.ok && mark.value !== null ? "signed_out" : "lockdown", life: OWNER_SESSION_SECS };
}

/** Alerts the Owner about something at the Grants page's Owner code: no Pending owner grant, so no app. */
function ownerAlert(request: Request, c: GrantsContext, p: Pages, session: GrantsSession, now: number) {
  return (kind: "denied" | "locked" | "backup_used" | "backup_spent_reuse" | "backup_set_made" | "totp_enrolled", backupReplaced = false) =>
    alertOwner({ env: c.env, f: c.fermata, db: c.db, waitUntil: c.waitUntil, request, siteName: p.shell.siteName, kind, owner: session.subjectId, now, pending: null, pastCodeStep: session.ownerVerified, ...(kind === "totp_enrolled" ? { ownPages: c.fermata.ownerPages } : {}), ...(backupReplaced ? { backupReplaced } : {}) });
}

async function audit(c: GrantsContext, event: "owner_view_verified" | "owner_view_denied" | "owner_totp_failed" | "owner_backup_code_used" | "owner_inbox_code_failed", subjectId: string): Promise<void> {
  const entry = makeAuditEntry({ event, subjectId });
  if (!entry.ok || !(await appendAudit(c.db, entry.value)).ok) logFermata(c.fermata.log, "grants_owner_step_failed");
}

const NOTHING = "result=nothing";
const FAILED = "result=failed";

/**
 * Ends `grantId` if it is one of `subjectId`'s active Grants: the library
 * must hold it for this Subject and no end entry may exist. Unknown,
 * another Subject's and already-ended ids answer the same, after the same
 * one list call. Answers the page's query.
 */
async function revokeOwn(c: GrantsContext, subjectId: string, grantId: string | null): Promise<string> {
  let records: { items: LibraryGrant[] };
  try {
    records = await c.api.listUserGrants(subjectId, { limit: GRANTS_LIST_MAX });
  } catch {
    logFermata(c.fermata.log, "grants_list_failed");
    return FAILED;
  }
  if (grantId === null || !records.items.some((r) => r.id === grantId && r.userId === subjectId)) return NOTHING;
  return endGrant(c, subjectId, grantId, "subject_revoked");
}

/**
 * The verified Owner ends `grantId` held by one of the Subjects the
 * all-Grants view lists (D-326): the same reads as the view, one Subject at
 * a time, then the same end as a Subject's own, as `owner_revoked`. A
 * Grant nobody listed holds answers NOTHING.
 */
async function revokeAsOwner(c: GrantsContext, owner: string, grantId: string): Promise<string> {
  const listed = await othersListed(c, owner);
  if (listed === null) return FAILED;
  for (const s of listed.subjects) {
    let records: { items: LibraryGrant[] };
    try {
      records = await c.api.listUserGrants(s.subjectId, { limit: GRANTS_LIST_MAX });
    } catch {
      logFermata(c.fermata.log, "grants_list_failed");
      return FAILED;
    }
    if (records.items.some((r) => r.id === grantId && r.userId === s.subjectId)) return endGrant(c, s.subjectId, grantId, "owner_revoked");
  }
  return NOTHING;
}

/** Ends a Grant the caller found `subjectId` holds: unless it already has an end entry, the entry (under the Grant's own Subject) first, then the library's record. */
async function endGrant(c: GrantsContext, subjectId: string, grantId: string, proof: "subject_revoked" | "owner_revoked"): Promise<string> {
  const ended = await grantEnded(c.db, grantId);
  if (!ended.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return FAILED;
  }
  if (ended.value) return NOTHING;
  // The end entry first: it is what makes the TokenAuthority refuse, whatever the library's KV still holds (D-255).
  if (!(await writeEnd(c.fermata.log, c.db, grantId, proof))) return FAILED;
  try {
    await c.api.revokeGrant(grantId, subjectId);
  } catch {
    // The Grant is ended for Cadence already; its record stays until a retry or its expiry, and shows as revoked.
    logFermata(c.fermata.log, "grants_revoke_library_failed");
  }
  return `revoked=${encodeURIComponent(grantId)}`;
}

/** One Subject's Grants as the page shows them, and `expired` written for each record in hand past its Grant's expiry; null when a read failed (logged). */
async function viewOf(c: GrantsContext, subjectId: string, now: number) {
  let records: { items: LibraryGrant[]; cursor?: string | undefined };
  try {
    records = await c.api.listUserGrants(subjectId, { limit: GRANTS_LIST_MAX });
  } catch {
    logFermata(c.fermata.log, "grants_list_failed");
    return null;
  }
  const [history, lastUsed] = await Promise.all([grantsHistory(c.db, subjectId), lastUsedOf(c.db, subjectId)]);
  if (!history.ok || !lastUsed.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return null;
  }
  const view = grantsView({ subjectId, records: records.items, more: records.cursor !== undefined, entries: history.value, lastUsed: lastUsed.value, now });
  // The record in hand proves expiry (D-255); a write that fails leaves the row shown as Expired and is tried again on the next read.
  for (const id of view.expiredProofs) await writeEnd(c.fermata.log, c.db, id, "expired");
  return { ...view, rows: view.rows.map((r) => ({ ...r, forAgents: tokenScopes(r.scopes.join(" ")) !== null })) };
}

/**
 * The other Subjects the Owner's view lists: the first OWNER_VIEW_SUBJECTS_MAX
 * with an email, the Owner left out, and whether there are more. One more
 * than the view's room is read past the Owner's own row, so the Owner never
 * takes a place. Null when the read failed (logged).
 */
async function othersListed(c: GrantsContext, owner: string): Promise<{ readonly subjects: readonly { readonly subjectId: string; readonly email: string }[]; readonly more: boolean } | null> {
  const subjects = await subjectsWithEmail(c.db, OWNER_VIEW_SUBJECTS_MAX + 2);
  if (!subjects.ok) {
    logFermata(c.fermata.log, "grants_read_failed");
    return null;
  }
  const rest = subjects.value.filter((s) => !grantsSessionIsOwner(s.subjectId, owner));
  return { subjects: rest.slice(0, OWNER_VIEW_SUBJECTS_MAX), more: rest.length > OWNER_VIEW_SUBJECTS_MAX };
}

/**
 * Every other listed Subject's Grants with its email, one Subject at a time
 * (D-326); null when a read failed. Like the Subject's own page, each read
 * writes `expired` for a record in hand past its Grant's expiry, so the
 * Owner's view writes end entries under other Subjects too.
 */
async function everyoneElse(c: GrantsContext, owner: string, now: number): Promise<{ readonly others: readonly SubjectGrants[]; readonly more: boolean } | null> {
  const listed = await othersListed(c, owner);
  if (listed === null) return null;
  const others: SubjectGrants[] = [];
  for (const s of listed.subjects) {
    const view = await viewOf(c, s.subjectId, now);
    if (view === null) return null;
    others.push(Object.freeze({ email: s.email, rows: view.rows, more: view.more }));
  }
  return { others, more: listed.more };
}

/** A code's answer on the page: at the Owner step or the backup form, what went wrong and what was typed (D-123). */
type CodeAnswer = { readonly at: "step" | "backup" | "lockdown"; readonly error: OwnerStepError; readonly typed: string } | AuthenticatorAnswer | InboxAnswer;

/**
 * The page with a session: its Subject's own Grants, and for the Owner
 * (Counterpoint decides) either the code step or, once the session is
 * verified, everyone else's and the backup codes (FER-0008 PR 4).
 * `answer` is a code's answer; its status is the error's.
 */
async function list(request: Request, c: GrantsContext, p: Pages, session: GrantsSession, now: number, answer?: CodeAnswer): Promise<Response> {
  const view = await viewOf(c, session.subjectId, now);
  if (view === null) return unavailableNow();
  let owner: OwnerSection | undefined;
  let lockdownOn: boolean | null = null;
  if (grantsSessionIsOwner(session.subjectId, c.fermata.ownerSubjectId)) {
    const ownPages = await ownerPagesPanel(request, c, p, now);
    if (ownPages === null) return unavailableNow();
    const pages = ownPages === undefined ? {} : { pages: ownPages };
    if (session.ownerVerified) {
      const [all, codes, lockdown, source, waiting] = await Promise.all([
        everyoneElse(c, session.subjectId, now),
        unspentBackupCodes(c.db, session.subjectId),
        lockdownRead(c.db),
        authenticatorSource(c.env, c.db, c.fermata.ownerSubjectId),
        waitingFor(request, c, p, now),
      ]);
      if (all === null) return unavailableNow();
      const state = lockdown.ok ? lockdownState(lockdown.value) : null;
      if (!codes.ok || state === null || !state.ok || source === null || waiting === "failed") {
        logFermata(c.fermata.log, "grants_read_failed");
        return unavailableNow();
      }
      const backup: BackupPanel = { ...codes.value, ...(answer?.at === "backup" ? { error: answer.error, typed: answer.typed } : {}) };
      const inbox: InboxPanel | undefined = waiting === null ? undefined : { ...waiting, ...(answer?.at === "inbox" ? { problem: answer.problem, typed: answer.typed } : {}) };
      const authenticator: AuthenticatorPanel = {
        source: source.kind,
        since: source.kind === "stored" ? source.since : null,
        ...(answer?.at === "authenticator" ? { ...(answer.error === undefined ? {} : { error: answer.error }), ...(answer.typed === undefined ? {} : { typed: answer.typed }), ...(answer.notice === undefined ? {} : { notice: answer.notice }) } : {}),
      };
      // Unknown reads as on: the page offers the clear, never a second press (FER-0009).
      const on = state.value.kind !== "Never" && state.value.kind !== "Off";
      const since = state.value.kind === "On" ? state.value.since : null;
      const panel: LockdownPanel = { on, since, ...(answer?.at === "lockdown" ? { error: answer.error, typed: answer.typed } : {}) };
      lockdownOn = on;
      owner = { kind: "all", others: all.others, more: all.more, backup, lockdown: panel, authenticator, ...(inbox === undefined ? {} : { inbox }), ...(ownPages === undefined ? {} : { pages: { ...ownPages, ...(answer?.at === "step" ? { error: answer.error, typed: answer.typed } : {}) } }) };
    } else if ((await ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId)) !== null) owner = answer?.at === "step" ? { kind: "step", error: answer.error, typed: answer.typed, ...pages } : { kind: "step", ...pages };
  }
  const query = new URL(request.url).searchParams;
  // Counterpoint decides whether Forget me may erase this Subject; anything but Allowed shows the Owner's words, never the form.
  const allowed = forgetAllowed(session.subjectId, c.fermata.ownerSubjectId);
  const forget = allowed.ok && allowed.value === "Allowed" ? "form" : "owner";
  const listed = grantsStatus(query, view, owner?.kind === "all" ? owner.others : []);
  const status = answer !== undefined ? null : ((lockdownOn === null ? null : lockdownStatus(query, lockdownOn)) ?? forgetStatus(query, forget === "owner") ?? listed);
  const notice = answer?.at === "authenticator" ? answer.notice : undefined;
  const error = answer === undefined || answer.at === "inbox" ? undefined : answer.error;
  const code = error === "locked" ? 429 : error === "refused" || answer?.at === "inbox" || notice === "expired" || notice === "ended" ? 400 : notice === "unavailable" || notice === "unmailed" ? 503 : 200;
  return new Response(renderGrants({ ...p.shell, rows: view.rows, status, more: view.more, forget, ...(owner === undefined ? {} : { owner }) }), { status: code, headers: pageHeaders(p.config.hsts) });
}
