// The Grants page's render functions (FER-0005, D-123, D-325). Pure, in
// Overture's shell like the sign-in pages: every value is escaped text,
// forms are native and labelled, a revoke needs a ticked confirmation
// (no script), and a status takes focus on load. Fermata ships no CSS.
// Each form is named: readers list a page's forms as landmarks, and an
// unnamed one is a stop nobody can tell apart from the next.
import type { OwnerProof, RequestBegan } from "@polyphony/counterpoint";
import { BACKUP_NUDGE_BELOW, GRANTS_AUTHENTICATOR_CONFIRM_PATH, GRANTS_AUTHENTICATOR_PATH, GRANTS_BACKUP_PATH, GRANTS_FORGET_PATH, GRANTS_INBOX_AGAIN_PATH, GRANTS_INBOX_CANCEL_PATH, GRANTS_INBOX_CODE_PATH, GRANTS_LIST_MAX, GRANTS_LOCKDOWN_PATH, GRANTS_OWNER_PATH, GRANTS_PATH, OWNER_VIEW_SUBJECTS_MAX, GRANTS_REVOKE_PATH, GRANTS_SIGN_OUT_PATH, type GrantRow, type GrantsStatus, type SubjectGrants } from "../grants_view/grants_view.ts";
import { grouped, otpauthUri } from "../owner_grant/enrolment.ts";
import { html, oauthPath } from "./escape.ts";
import { type Shell, type SignInPage, lifetimeInWords, page, signInForm } from "./pages.ts";

const FOOTER = "Signing in with your email only proves you can read it. You see and revoke only your own connections.";

/** The Owner's part of the page (D-326): the code step, or everyone else's Grants once it passed. Absent for a Visitor. */
export type OwnerSection =
  | { readonly kind: "step"; readonly error?: OwnerStepError; readonly typed?: string; readonly pages?: OwnerPagesPanel }
  | { readonly kind: "all"; readonly others: readonly SubjectGrants[]; readonly more: boolean; readonly backup?: BackupPanel; readonly lockdown?: LockdownPanel; readonly authenticator?: AuthenticatorPanel; readonly inbox?: InboxPanel; readonly pages?: OwnerPagesPanel };

/**
 * The Owner's own pages (FER-0013, D-426), absent while their switch is off:
 * whether this browser is signed in to them, or a code here would do it, or
 * Lockdown keeps them closed; the longest a session lasts, in seconds; and,
 * on the verified page, the answer to a code that would have started one.
 */
export type OwnerPagesPanel = { readonly state: "signed_in" | "signed_out" | "lockdown"; readonly life: number; readonly error?: OwnerStepError; readonly typed?: string };

/**
 * The Owner's authenticator on the verified view (FER-0012, D-374): the
 * setup script's (deploy) or one set up here and since when, a notice
 * (AuthenticatorNotice), and a code step's answer.
 */
export type AuthenticatorPanel = { readonly source: "deploy" | "stored"; readonly since: number | null; readonly notice?: AuthenticatorNotice; readonly error?: OwnerStepError; readonly typed?: string };

/** expired: the last setup took too long; ended: something else ended it (Lockdown, FER-0019); unavailable: setting up doesn't work now. */
export type AuthenticatorNotice = "expired" | "ended" | "unavailable";

/** Why the Inbox code field is shown again: not such a code's shape, which counts no try, or a wrong one with the tries left. */
export type InboxProblem = { readonly kind: "shape" } | { readonly kind: "wrong"; readonly left: number };

/** What waits for a code from the Owner's inbox in this session (FER-0019, D-441), how many of its mails are used, and a try's answer or that the last mail couldn't be sent. */
export type InboxPanel = { readonly purpose: OwnerProof; readonly beganWith: RequestBegan; readonly mails: { readonly used: number; readonly most: number }; readonly problem?: InboxProblem; readonly typed?: string; readonly notice?: "unmailed" };

/** The enrol page (FER-0012): the new secret, shown once, and the confirm form; without `secret`, the confirm form alone after a wrong code. */
export interface AuthenticatorSetupPage extends Shell {
  /** The secret as base32 text, ungrouped, and its otpauth URI's QR code as inline SVG (the shell draws it; no image request). */
  readonly secret?: string;
  readonly qr?: string;
  readonly error?: OwnerStepError;
  /** What was typed before a refused confirm, kept so nothing is lost (D-123). */
  readonly typed?: string;
  /** The app's code can't pass yet: the code that started this used the same 30 seconds. */
  readonly wait?: true;
}

/** The done page (FER-0012): and the new backup set, shown once, when the setup began with a backup code. */
export interface AuthenticatorDonePage extends Shell {
  readonly codes?: readonly string[];
  /** The Owner's own pages are open, so other browsers were signed out of those too (FER-0013). */
  readonly ownPages?: boolean;
}

/** Lockdown on the verified view (FER-0009): whether it is on and since when, and a code step's answer. */
export type LockdownPanel = { readonly on: boolean; readonly since: number | null; readonly error?: OwnerStepError; readonly typed?: string };

/** The Owner's backup codes on the verified view (FER-0008 PR 4): whether a set was made, how many are unspent, and a code step's answer. */
export type BackupPanel = { readonly live: boolean; readonly unspent: number; /** Codes in the live set, spent or not (FER-0012 PR 3); absent, nothing is said about codes used. */ readonly size?: number; readonly error?: OwnerStepError; readonly typed?: string };

/** The page that shows a new set once (FER-0008 PR 4): the codes as shown, grouped. */
export interface BackupCodesPage extends Shell {
  readonly codes: readonly string[];
}

export type OwnerStepError = "refused" | "locked";

export interface GrantsPage extends Shell {
  readonly rows: readonly GrantRow[];
  readonly status: GrantsStatus | null;
  readonly more: boolean;
  readonly owner?: OwnerSection;
  /** Forget me's part (FER-0010): the form, or for the Owner the words that Forget me doesn't erase the site owner. The form when absent. */
  readonly forget?: "form" | "owner";
}

export interface OpenGrantsPage extends Shell {
  /** Where Open posts: the link's own path. */
  readonly action: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

type Utc = { readonly year: number; readonly month: number; readonly day: number; readonly hour: number; readonly minute: number; readonly second: number };

/** A time in seconds as UTC calendar parts (days to civil date, proleptic Gregorian). No clock is read. */
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function utc(seconds: number): Utc {
  const whole = Math.floor(seconds);
  const days = Math.floor(whole / DAY);
  const rest = whole - days * DAY;
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return { year, month, day, hour: Math.floor(rest / HOUR), minute: Math.floor((rest % HOUR) / MINUTE), second: rest % MINUTE };
}

const two = (n: number) => String(n).padStart(2, "0");

/** A time in seconds, in words, in UTC: "12 December 2026 at 17:05 UTC". */
export function dateInWords(seconds: number): string {
  const t = utc(seconds);
  return `${t.day} ${MONTHS[t.month - 1] ?? ""} ${t.year} at ${two(t.hour)}:${two(t.minute)} UTC`;
}

/** The same time as a machine-readable `datetime`: "2026-12-12T17:05:00Z". */
export function isoUtc(seconds: number): string {
  const t = utc(seconds);
  return `${t.year}-${two(t.month)}-${two(t.day)}T${two(t.hour)}:${two(t.minute)}:${two(t.second)}Z`;
}

function time(seconds: number): string {
  return `<time datetime="${isoUtc(seconds)}">${html(dateInWords(seconds))}</time>`;
}

function stateWords(r: GrantRow): string {
  const at = r.endedAt === null ? "" : ` on ${dateInWords(r.endedAt)}`;
  switch (r.state) {
    case "active":
      return "Active";
    case "revoked":
      return `Revoked${at}`;
    case "revoked_by_owner":
      return `Revoked by the site owner${at}`;
    case "expired":
      return `Expired${at}`;
    case "ended":
      return "Ended";
  }
}

/**
 * One Grant's panel. `id` names its heading; `level` is its heading's;
 * `email` is another Subject's, in the verified Owner's view. Each active
 * Grant gets a revoke form carrying only its id, named for the client and,
 * for another Subject's, that Subject's email.
 */
function grantPanel(r: GrantRow, n: number, o: { readonly id?: string; readonly level?: 2 | 4; readonly email?: string } = {}): string {
  const id = o.id ?? `grant-${n}`;
  const h = `h${o.level ?? 2}`;
  const confirm = o.id === undefined ? `confirm-${n}` : `confirm-${o.id}`;
  const what = html(o.email === undefined ? r.client : `${r.client} for ${o.email}`);
  const scopes = r.scopes.map((s) => `<li><code>${html(s)}</code></li>`).join("\n");
  const forAgents = r.forAgents === true ? "\n<p>For your agents: can write drafts for your blog, and publish there once the app says you agreed</p>" : "";
  const revoke =
    r.state !== "active"
      ? ""
      : `
<form method="post" action="${GRANTS_REVOKE_PATH}" aria-label="Revoke ${what}">
<input type="hidden" name="grant" value="${html(r.grantId)}">
<fieldset class="field">
<legend>Revoke ${what}</legend>
<input id="${confirm}" name="confirm" type="checkbox" value="yes" required>
<label for="${confirm}">Yes, revoke ${what} (required)</label>
</fieldset>
<button class="button" type="submit">Revoke</button>
</form>`;
  return `<article class="panel" aria-labelledby="${id}">
<${h} id="${id}">${html(r.client)}</${h}>
<dl>
<dt>Status</dt>
<dd>${html(stateWords(r))}</dd>
<dt>Can use</dt>
<dd><ul>
${scopes}
</ul>${forAgents}</dd>
<dt>Connected</dt>
<dd>${time(r.grantedAt)}</dd>
${r.expiresAt === null ? "" : `<dt>${r.state === "active" ? "Expires" : "Was due to expire"}</dt>\n<dd>${time(r.expiresAt)}</dd>\n`}<dt>Last used</dt>
<dd>${r.lastUsedAt === null ? "Never" : time(r.lastUsedAt)}</dd>
</dl>${revoke}
</article>`;
}

const FORGET_OWNER = "Forget me doesn't erase the site owner.";

function statusWords(s: GrantsStatus): string {
  if (s.kind === "forget") return s.state === "owner" ? `Nothing was deleted. ${FORGET_OWNER}` : "Nothing was deleted. Tick the box to confirm Forget me.";
  if (s.kind === "inbox") return "Cancelled. The emailed code no longer works, and nothing was made.";
  if (s.kind === "lockdown") {
    if (s.state === "unchanged") return "Nothing changed: Lockdown was already in that state.";
    return s.state === "on" ? "Lockdown is on. Every connection is stopped and nothing new is granted." : "Lockdown is off. New sign-ins work again; connections from before it stay stopped.";
  }
  if (s.kind === "revoked") return s.email === undefined ? `Revoked ${s.client}. It can no longer use your connection.` : `Revoked ${s.client} for ${s.email}. It can no longer use their connection.`;
  return s.kind === "nothing" ? "Nothing was revoked." : "We couldn't revoke that. Try again.";
}

/** The Sign out form: it ends both sessions in this browser, so the confirm page has it too. */
export const SIGN_OUT = `<form method="post" action="${GRANTS_SIGN_OUT_PATH}" aria-label="Sign out">
<button class="button" type="submit">Sign out</button>
</form>`;

const STILL_SIGNED_IN = `
<section class="panel" aria-labelledby="own-pages">
<h2 id="own-pages">You are still signed in to your own pages</h2>
<p>You have been signed out of this page, but not of your own pages in this browser.</p>
${SIGN_OUT}
</section>`;

/** The Grants page's email form (D-325): the sign-in form, posting to /oauth/grants with the grants Turnstile action. `ownerSession`: this browser's Grants session has ended but the Owner is still signed in to their own pages, so the page also offers to sign out (FER-0013). */
export function renderGrantsSignIn(m: SignInPage & { readonly ownerSession?: true }): string {
  const title = "See your connections";
  const body = `<p>Enter your email address to see the apps you connected and switch any of them off.</p>
<section class="panel" aria-label="${title}">
${signInForm({ ...m.form, purpose: "grants" })}
</section>
<p>Following a link from another site shows this form again, even if you are signed in: the page only opens from this site.</p>${m.ownerSession === undefined ? "" : STILL_SIGNED_IN}`;
  return page(m, m.form.error === undefined ? title : `Error: ${title}`, body, title, FOOTER);
}

export function renderGrantsCheckInbox(m: Shell & { readonly linkLifetime: number }): string {
  return page(
    m,
    "Check your inbox for your connections link",
    `<p role="status">If that address can receive mail, a Sign-in link to your connections is on its way. Open it in this browser within ${html(lifetimeInWords(m.linkLifetime))}. It works once.</p>
<p>No mail? Check your spam folder, or ask again.</p>`,
    "Check your inbox",
    FOOTER,
  );
}

/** A Grants link's page in the browser that asked: one button, which starts the Grants session. */
export function renderOpenGrants(m: OpenGrantsPage): string {
  const action = oauthPath(m.action) ?? "/oauth/link";
  return page(
    m,
    "Open your connections",
    `<p>This link opens the page where you see and revoke your connections, in this browser, for a short time.</p>
<form method="post" action="${html(action)}">
<button class="button" type="submit" name="decision" value="open">Open your connections</button>
</form>`,
    "Open your connections",
    FOOTER,
  );
}

export const STEP_ERROR: Record<OwnerStepError, string> = {
  refused: "That code didn't work. Enter the next code from your authenticator app, or a backup code you haven't used.",
  locked: "Too many codes were wrong in the last hour. Try again later.",
};

/** What the code step says about the Owner's own pages. */
function stepPages(p: OwnerPagesPanel | undefined): string {
  if (p === undefined) return "";
  return p.state === "lockdown" ? "<p>Lockdown is on, so the code doesn't open your own pages.</p>\n" : `<p>The code also signs you in to your own pages in this browser, for ${html(lifetimeInWords(p.life))} at most.</p>\n`;
}

/** What the verified page says about them, beside Sign out. */
function verifiedPages(o: OwnerSection | undefined): string {
  if (o?.kind !== "all" || o.pages === undefined || o.pages.state === "signed_out") return "";
  if (o.pages.state === "lockdown") return "\n<p>Lockdown is on, so your own pages stay closed.</p>";
  return `\n<p>You are also signed in to your own pages in this browser: for ${html(lifetimeInWords(o.pages.life))} at most, or until you haven't used them for an hour. Signing out ends that too.</p>`;
}

/** On the verified page of a browser not signed in to them: the code step again, to sign in now (FER-0013; D-123: the same field as the step). */
function ownPagesSection(p: OwnerPagesPanel): string {
  return `<section class="panel" aria-labelledby="own-pages">
<h2 id="own-pages">Your own pages</h2>
<p>Enter a code to open your own pages in this browser, for ${html(lifetimeInWords(p.life))} at most.</p>
<form method="post" action="${GRANTS_OWNER_PATH}" novalidate aria-label="Sign in to your own pages">
<div class="field">
<label for="own-pages-code">Code from your authenticator app or a backup code</label>
<p class="hint" id="own-pages-code-hint" data-hint>Signing in to your own pages takes a fresh code.</p>
${p.error === undefined ? "" : `<p class="error" id="own-pages-code-error" data-error>${html(STEP_ERROR[p.error])}</p>\n`}<input id="own-pages-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${p.typed === undefined ? "" : ` value="${html(p.typed)}"`} aria-describedby="own-pages-code-hint${p.error === undefined ? "" : " own-pages-code-error"}"${p.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">Sign in to your own pages</button>
</form>
</section>`;
}

/** The Owner's code step: a native labelled field that accepts paste and password managers, and an error that names it (D-123). */
function ownerStep(error: OwnerStepError | undefined, typed: string | undefined, pages: OwnerPagesPanel | undefined): string {
  const message = error === undefined ? "" : STEP_ERROR[error];
  return `<section class="panel" aria-labelledby="owner-step">
<h2 id="owner-step">Everyone's connections</h2>
<p>As the site owner you can see every connection, after a code from your authenticator app.</p>
${stepPages(pages)}<form method="post" action="${GRANTS_OWNER_PATH}" novalidate aria-label="Confirm with your authenticator">
<div class="field">
<label for="owner-code">Code from your authenticator app or a backup code</label>
<p class="hint" id="owner-code-hint" data-hint>The 6-digit code from your authenticator app, or one of your backup codes.</p>
${error === undefined ? "" : `<p class="error" id="owner-code-error" data-error>${html(message)}</p>\n`}<input id="owner-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${typed === undefined ? "" : ` value="${html(typed)}"`} aria-describedby="owner-code-hint${error === undefined ? "" : " owner-code-error"}"${error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">See everyone's connections</button>
</form>
</section>`;
}

/** Everyone else's Grants, by Subject email, after the Owner's code step, each active one revocable by the Owner (PR 4b). */
function others(list: readonly SubjectGrants[], more: boolean): string {
  const body =
    list.length === 0
      ? "<p>Nobody else has connections.</p>"
      : list
          .map((s, i) => {
            const rows = s.rows.length === 0 ? "<p>No connections.</p>" : s.rows.map((r, j) => grantPanel(r, j + 1, { id: `subject-${i + 1}-grant-${j + 1}`, level: 4, email: s.email })).join("\n");
            const more = s.more ? `\n<p>Only the first ${GRANTS_LIST_MAX} are shown.</p>` : "";
            return `<section aria-labelledby="subject-${i + 1}">
<h3 id="subject-${i + 1}">${html(s.email)}</h3>
${rows}${more}
</section>`;
          })
          .join("\n");
  return `<section aria-labelledby="everyone">
<h2 id="everyone">Everyone else's connections</h2>
${body}${more ? `\n<p>Only the first ${OWNER_VIEW_SUBJECTS_MAX} people are shown.</p>` : ""}
</section>`;
}

/** How many codes are left, in words, with a nudge when few or none are. */
function backupCount(b: BackupPanel): string {
  if (!b.live) return "You have no backup codes yet. Make a set and keep it offline: it lets you in if you lose your authenticator app.";
  const n = b.unspent === 0 ? "No backup codes left." : b.unspent === 1 ? "1 backup code left." : `${b.unspent} backup codes left.`;
  if (b.unspent < BACKUP_NUDGE_BELOW) return `${n} Make a new set soon, before they run out.`;
  // A code was used since this set was made (FER-0012 PR 3): offer the replacement the panel's own form makes.
  const used = (b.size ?? b.unspent) - b.unspent;
  return used > 0 ? `${n} You have used ${used} since this set was made: make a new set below to replace ${used === 1 ? "it" : "them"}.` : n;
}

/** The backup section: the count, and a form that takes one more Owner code to make a new set (D-123: the same field as the step). */
function backupSection(b: BackupPanel): string {
  const message = b.error === undefined ? "" : STEP_ERROR[b.error];
  return `<section class="panel" aria-labelledby="backup">
<h2 id="backup">Backup codes</h2>
<p>${html(backupCount(b))}</p>
<form method="post" action="${GRANTS_BACKUP_PATH}" novalidate aria-label="Make new backup codes">
<div class="field">
<label for="backup-code">Code from your authenticator app or a backup code</label>
<p class="hint" id="backup-code-hint" data-hint>Making new codes takes a fresh code, and then one we email you. The new set of ten replaces the old one and is shown once.</p>
${b.error === undefined ? "" : `<p class="error" id="backup-code-error" data-error>${html(message)}</p>\n`}<input id="backup-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${b.typed === undefined ? "" : ` value="${html(b.typed)}"`} aria-describedby="backup-code-hint${b.error === undefined ? "" : " backup-code-error"}"${b.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">Make new backup codes</button>
</form>
</section>`;
}

export const AUTHENTICATOR_FIRST = "Your authenticator is the one the setup script gave you. If you lose it, sign in, enter a backup code below and set up a new one here.";
export const AUTHENTICATOR_EXPIRED = "That setup took longer than 10 minutes and was cancelled. Start again with a new code.";
const NOTICES: Readonly<Record<AuthenticatorNotice, string>> = Object.freeze({
  expired: AUTHENTICATOR_EXPIRED,
  ended: "That setup can't be finished any more. Start again with a new code.",
  unavailable: "Setting up a new authenticator isn't available right now. Your authenticator still works.",
});

const INBOX_WHAT: Readonly<Record<OwnerProof, string>> = Object.freeze({ authenticator: "a new authenticator", backup_codes: "new backup codes" });

/** What a try's answer says. */
const inboxProblem = (i: InboxProblem): string =>
  i.kind === "shape" ? "That isn't an emailed code. It has 8 letters and digits, like ABCD-EFGH." : `That isn't the code we emailed you. You can try ${i.left === 1 ? "once more" : `${i.left} more times`}.`;

/** One of the waiting request's one-button forms: it names the purpose the page showed. */
const inboxButton = (path: string, purpose: OwnerProof, label: string): string => `<form method="post" action="${path}" aria-label="${label}">
<input type="hidden" name="purpose" value="${html(purpose)}">
<button class="button" type="submit">${label}</button>
</form>`;

/** The code from the Owner's inbox (FER-0019): first on the page, with what it is for above the field, and what to do if someone else asked. Only the session that asked gets it. */
function inboxSection(i: InboxPanel, lockdownOn: boolean): string {
  const what = INBOX_WHAT[i.purpose];
  const old = i.purpose === "backup_codes" || i.beganWith === "backup" ? "\n<p>When you finish, your old backup codes stop working and you get new ones.</p>" : "";
  const more = i.mails.used < i.mails.most;
  const next = more ? "press Send it again" : "start again below with a new code";
  const notice = i.notice === undefined ? "" : `<p class="status" role="status" tabindex="-1" autofocus>We couldn't send the email with your code, so there is no code to type yet. Nothing has changed: your authenticator and backup codes still work. To get a code, ${next}.</p>\n`;
  const used = i.mails.used > 1 ? `\n<p>You have used ${i.mails.used} of ${i.mails.most} emails. Only the code in the newest one works.</p>` : "";
  const problem = i.problem === undefined ? "" : `<p class="error" id="inbox-code-error" data-error>${html(inboxProblem(i.problem))}</p>\n`;
  return `<section class="panel" aria-labelledby="inbox-code-title">
<h2 id="inbox-code-title">Enter the code we emailed you</h2>
${notice}<p>You asked for ${what}. The code goes to your email address. It works for 10 minutes from when you asked, and only here.</p>${old}${used}
<p>If you didn't ask for this, don't type the code anywhere. Someone has used one of your codes. ${lockdownOn ? "Lockdown is already on: press Cancel, then run the setup script's authenticator reset." : "Press Lockdown below, which also cancels this, and check your other sign-ins."}</p>
<form method="post" action="${GRANTS_INBOX_CODE_PATH}" novalidate aria-label="Enter the code we emailed you">
<input type="hidden" name="purpose" value="${html(i.purpose)}">
<div class="field">
<label for="inbox-code">Code from the email</label>
<p class="hint" id="inbox-code-hint" data-hint>8 letters and digits, like ABCD-EFGH. Not the code from your authenticator app.</p>
${problem}<input id="inbox-code" name="code" type="text" autocomplete="off" spellcheck="false"${i.typed === undefined ? "" : ` value="${html(i.typed)}"`} aria-describedby="inbox-code-hint${problem === "" ? "" : " inbox-code-error"}"${problem === "" ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">Continue</button>
</form>
<p>If the email doesn't come, look in your spam folder. Nothing has changed yet, and your authenticator and backup codes still work. ${more ? "Send it again emails a new code. The 10 minutes don't start over." : "To get another email, start again below with a new code."}</p>
${more ? `${inboxButton(GRANTS_INBOX_AGAIN_PATH, i.purpose, "Send it again")}\n` : ""}<p>Cancel ends this request, and the emailed code then does nothing.</p>
${inboxButton(GRANTS_INBOX_CANCEL_PATH, i.purpose, "Cancel")}
</section>`;
}

/** The Authenticator section: which authenticator is in use, and a form that takes one more Owner code to set up a new one (D-123: the same field as the step). */
function authenticatorSection(a: AuthenticatorPanel): string {
  const message = a.error === undefined ? "" : STEP_ERROR[a.error];
  const words = a.source === "stored" && a.since !== null ? `Your authenticator was set up here on ${html(dateInWords(a.since))}.` : html(AUTHENTICATOR_FIRST);
  const notice = a.notice === undefined ? "" : `<p class="status" role="status">${html(NOTICES[a.notice])}</p>\n`;
  return `<section class="panel" aria-labelledby="authenticator">
<h2 id="authenticator">Authenticator</h2>
${notice}<p>${words}</p>
<form method="post" action="${GRANTS_AUTHENTICATOR_PATH}" novalidate aria-label="Set up a new authenticator">
<div class="field">
<label for="authenticator-code">Code from your authenticator app or a backup code</label>
<p class="hint" id="authenticator-code-hint" data-hint>Setting up a new authenticator takes a fresh code, and then one we email you. The old one keeps working until you confirm the new one.</p>
${a.error === undefined ? "" : `<p class="error" id="authenticator-code-error" data-error>${html(message)}</p>\n`}<input id="authenticator-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${a.typed === undefined ? "" : ` value="${html(a.typed)}"`} aria-describedby="authenticator-code-hint${a.error === undefined ? "" : " authenticator-code-error"}"${a.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">Set up a new authenticator</button>
</form>
</section>`;
}

/** The panic button, or the clear while Lockdown is on: one more Owner code, in the same field as the step (D-123). */
function lockdownSection(l: LockdownPanel): string {
  const message = l.error === undefined ? "" : STEP_ERROR[l.error];
  const words = l.on
    ? `Lockdown is on${l.since === null ? "" : ` since ${html(isoUtc(l.since))}`}. Every connection is stopped, yours too, and nothing new is granted. Ending it lets people sign in again; every connection from before stays stopped.`
    : "If anything might be loose, lock everything down: every connection stops on its next call, yours too, and nothing new is granted until you end it.";
  return `<section class="panel" aria-labelledby="lockdown">
<h2 id="lockdown">${l.on ? "Lockdown is on" : "Lockdown"}</h2>
<p>${words}</p>
<form method="post" action="${GRANTS_LOCKDOWN_PATH}" novalidate aria-label="${l.on ? "End Lockdown" : "Lock everything down"}">
<input type="hidden" name="state" value="${l.on ? "off" : "on"}">
<div class="field">
<label for="lockdown-code">Code from your authenticator app or a backup code</label>
<p class="hint" id="lockdown-code-hint" data-hint>${l.on ? "Ending Lockdown takes a fresh code." : "Locking down takes a fresh code."}</p>
${l.error === undefined ? "" : `<p class="error" id="lockdown-code-error" data-error>${html(message)}</p>
`}<input id="lockdown-code" name="code" type="text" autocomplete="one-time-code" spellcheck="false"${l.typed === undefined ? "" : ` value="${html(l.typed)}"`} aria-describedby="lockdown-code-hint${l.error === undefined ? "" : " lockdown-code-error"}"${l.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">${l.on ? "End Lockdown" : "Lock everything down"}</button>
</form>
</section>`;
}

/**
 * The verified Owner's backup codes come first, above every list: how many
 * are left is what the Owner most needs to see, and the form's field is in
 * view without scrolling (FER-0008 PR 4).
 */
function backupPart(o: OwnerSection | undefined): string {
  if (o?.kind !== "all") return "";
  // Lockdown comes first of all: in an emergency it is what the Owner came for (FER-0009).
  return `${o.lockdown === undefined ? "" : `${lockdownSection(o.lockdown)}\n`}${o.backup === undefined ? "" : `${backupSection(o.backup)}\n`}${o.authenticator === undefined ? "" : `${authenticatorSection(o.authenticator)}\n`}${o.pages?.state === "signed_out" ? `${ownPagesSection(o.pages)}\n` : ""}`;
}

function ownerPart(o: OwnerSection | undefined): string {
  if (o === undefined) return "";
  if (o.kind === "step") return `\n${ownerStep(o.error, o.typed, o.pages)}`;
  return `\n${others(o.others, o.more)}`;
}

/**
 * Forget me (FER-0010, D-364): what goes and what stays, and a form whose
 * only field is a required confirmation. It names no address: the server
 * acts on the session's own Subject. The Owner gets the words instead.
 */
function forgetSection(kind: "form" | "owner"): string {
  const body =
    kind === "owner"
      ? `<p>${html(FORGET_OWNER)} The site owner's address is part of the site's setup, and changes there.</p>`
      : `<p>Every connection is revoked at once, and your email address, your sign-in links and when each connection was last used are deleted.</p>
<p>The Audit log keeps its entries for each connection and for this request, under an ID that isn't your address, until they are a year old.</p>
<form method="post" action="${GRANTS_FORGET_PATH}" aria-label="Forget me">
<fieldset class="field">
<legend>Forget me</legend>
<input id="forget-confirm" name="confirm" type="checkbox" value="yes" required>
<label for="forget-confirm">Yes, revoke every connection and delete my email address (required)</label>
</fieldset>
<button class="button" type="submit">Forget me</button>
</form>`;
  return `<section class="panel" aria-labelledby="forget-me">
<h2 id="forget-me">Forget me</h2>
${body}
</section>`;
}

/** Each state of the page has its own title, each naming the h1 (WCAG 2.4.2). */
function titleOf(o: OwnerSection | undefined): string {
  if (o === undefined) return "Your connections";
  if (o.kind === "all" && o.inbox !== undefined) return "Your connections: enter the code we emailed you";
  return o.kind === "step" ? "Your connections, site owner" : "Your connections and everyone else's";
}

/** The Grants page itself: the session Subject's Grants, a status if any, the Owner's part, and sign-out. */
export function renderGrants(m: GrantsPage): string {
  const lockdownError = m.owner?.kind === "all" ? m.owner.lockdown?.error : undefined;
  const authenticatorError = m.owner?.kind === "all" ? m.owner.authenticator?.error : undefined;
  const pagesError = m.owner?.kind === "all" && m.owner.pages?.state === "signed_out" ? m.owner.pages.error : undefined;
  const stepError = m.owner?.kind === "step" ? m.owner.error : m.owner?.kind === "all" ? (lockdownError ?? authenticatorError ?? pagesError ?? m.owner.backup?.error) : undefined;
  const field = m.owner?.kind === "all" ? (lockdownError !== undefined ? "lockdown-code" : authenticatorError !== undefined ? "authenticator-code" : pagesError !== undefined ? "own-pages-code" : "backup-code") : "owner-code";
  const waiting = m.owner?.kind === "all" ? m.owner.inbox : undefined;
  const summary = waiting?.problem !== undefined ? { id: "inbox-code", words: inboxProblem(waiting.problem) } : stepError !== undefined ? { id: field, words: STEP_ERROR[stepError] } : undefined;
  const status =
    summary !== undefined
      ? `<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul><li><a href="#${summary.id}">${html(summary.words)}</a></li></ul>
</div>
`
      : m.status === null
        ? ""
        : `<p class="status" role="status" tabindex="-1" autofocus>${html(statusWords(m.status))}</p>\n`;
  const list = m.rows.length === 0 ? "<p>You have no connections.</p>" : m.rows.map((r, i) => grantPanel(r, i + 1)).join("\n");
  const more = m.more ? `\n<p>Only your first ${GRANTS_LIST_MAX} connections are shown.</p>` : "";
  return page(
    m,
    `${summary === undefined ? "" : "Error: "}${titleOf(m.owner)}`,
    `${status}${waiting === undefined ? "" : `${inboxSection(waiting, m.owner?.kind === "all" && m.owner.lockdown?.on === true)}\n`}<p>Each app you connected, what it can use, and when it was last used. Revoking one stops it on its next call.</p>
${backupPart(m.owner)}${list}${more}${ownerPart(m.owner)}
${forgetSection(m.forget ?? "form")}${verifiedPages(m.owner)}
${SIGN_OUT}`,
    "Your connections",
    FOOTER,
  );
}

/**
 * A new backup set, shown once (FER-0008 PR 4, D-36): the answer to the
 * POST that made it, served no-store; reloading never shows it again.
 */
export function renderBackupCodes(m: BackupCodesPage): string {
  const list = m.codes.map((c) => `<li><code>${html(c)}</code></li>`).join("\n");
  return page(
    m,
    "Your new backup codes",
    `<p>Keep these offline. Each works once. The old ones no longer work.</p>
<ol class="backup-codes">
${list}
</ol>
<p>Save them in your password manager or print them now: this page won't show them again.</p>
<form method="get" action="${GRANTS_PATH}" aria-label="Back to your connections">
<button class="button" type="submit">Back to your connections</button>
</form>`,
    "Your new backup codes",
    FOOTER,
  );
}

/**
 * Forget me's done page (FER-0010): the answer to the POST that erased the
 * Subject, served no-store with the session cookie cleared. No list and no
 * sign-out: there is nothing left to see.
 */
export function renderForgotten(m: Shell): string {
  return page(
    m,
    "You're forgotten",
    `<p role="status">Every connection you made is revoked, and your email address is deleted from this site.</p>
<p>The Audit log keeps its entries for your connections and for this request, under an ID that isn't your address, until they are a year old. Signing in again later starts afresh.</p>`,
    "You're forgotten",
    FOOTER,
  );
}

/**
 * A new authenticator (FER-0012, D-374): the answer to the POST that made
 * it, served no-store, with the secret as a QR code, as text and as an
 * otpauth link, and the confirm form. Reloading never shows it again;
 * after a wrong code the page has the form alone.
 */
export function renderAuthenticatorSetup(m: AuthenticatorSetupPage): string {
  const message = m.error === undefined ? "" : STEP_ERROR[m.error];
  const wait = m.wait === true ? '<p class="status" role="status" tabindex="-1" autofocus>Your app is still showing a code from the same 30 seconds as the code you just used. Wait for it to change, then enter the new one. Nothing was counted.</p>\n' : "";
  const shown =
    m.secret === undefined
      ? "<p>Enter the code your authenticator app shows now for this site. The setup key isn't shown again: to see it, start again from your connections page.</p>"
      : `<p>Add this site to your authenticator app: scan the QR code, or type the setup key in. Then enter the code it shows to confirm.</p>
<div class="qr">
${m.qr ?? ""}
<p>Setup key: <code>${html(grouped(m.secret))}</code></p>
</div>
<p><a href="${html(otpauthUri(m.siteName, m.secret))}">Open in your app</a>: your authenticator app on this device.</p>
<p>This page won't show the key again. The setup is cancelled if you don't confirm it within 10 minutes. Enter the code after the one your app shows now: the code you just used took these 30 seconds.</p>`;
  const errorSummary =
    m.error === undefined
      ? ""
      : `<div class="error-summary" tabindex="-1" autofocus aria-labelledby="error-summary-title">
<h2 id="error-summary-title">There is a problem</h2>
<ul><li><a href="#confirm-code">${html(message)}</a></li></ul>
</div>
`;
  return page(
    m,
    `${m.error === undefined ? "" : "Error: "}Set up your new authenticator`,
    `${errorSummary}${wait}${shown}
<form method="post" action="${GRANTS_AUTHENTICATOR_CONFIRM_PATH}" novalidate aria-label="Confirm your new authenticator">
<div class="field">
<label for="confirm-code">Code from your new authenticator</label>
<p class="hint" id="confirm-code-hint" data-hint>The 6-digit code your app shows for this site now. Until you confirm, your old authenticator keeps working.</p>
${m.error === undefined ? "" : `<p class="error" id="confirm-code-error" data-error>${html(message)}</p>\n`}<input id="confirm-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" spellcheck="false"${m.typed === undefined ? "" : ` value="${html(m.typed)}"`} aria-describedby="confirm-code-hint${m.error === undefined ? "" : " confirm-code-error"}"${m.error === undefined ? "" : ' aria-invalid="true"'}>
</div>
<button class="button" type="submit">Confirm</button>
</form>
<form method="get" action="${GRANTS_PATH}" aria-label="Back to your connections">
<button class="button" type="submit">Back to your connections</button>
</form>`,
    "Set up your new authenticator",
    FOOTER,
  );
}

/**
 * An Inbox code that can't be used (FER-0019, D-441): one answer for a code
 * from another session, one used before, one too old, too many tries, and
 * anything else that ended the request, so it says nothing about which.
 */
export function renderInboxCodeEnded(m: Shell): string {
  return page(
    m,
    "That code can't be used any more",
    `<p>That code can't be used any more. Start again.</p>
<form method="get" action="${GRANTS_PATH}" aria-label="Back to your connections">
<button class="button" type="submit">Back to your connections</button>
</form>`,
    "That code can't be used any more",
    FOOTER,
  );
}

/** The new authenticator is confirmed (FER-0012): and, when it began with a backup code, the new backup set shown once. */
export function renderAuthenticatorDone(m: AuthenticatorDonePage): string {
  const codes =
    m.codes === undefined
      ? ""
      : `<h2>Your new backup codes</h2>
<p>You started with a backup code, so a new set was made. The old backup codes no longer work. Keep these offline; each works once.</p>
<ol class="backup-codes">
${m.codes.map((c) => `<li><code>${html(c)}</code></li>`).join("\n")}
</ol>
<p>Save them in your password manager or print them now: this page won't show them again.</p>
`;
  return page(
    m,
    "Your new authenticator is set up",
    `<p role="status">Your new authenticator is set up. Codes from the old one no longer work. Every other browser signed in to this page${m.ownPages === true ? " or to your own pages" : ""} was signed out.</p>
${codes}<form method="get" action="${GRANTS_PATH}" aria-label="Back to your connections">
<button class="button" type="submit">Back to your connections</button>
</form>`,
    "Your new authenticator is set up",
    FOOTER,
  );
}
