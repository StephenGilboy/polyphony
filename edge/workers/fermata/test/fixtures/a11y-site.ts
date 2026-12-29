// The site Fermata hands the a11y testkit (D-121, FER-0003 acceptance 7):
// its page registry, sample page models, headers module and the sign-in
// form's error case (the error state is checked by the form flow, which
// submits it, not as a page sample: its summary takes focus on load). The pages use Overture's shell files (D-261); the
// testkit serves Overture's committed assets folder at /assets/, so the
// samples point there with SRI hashes of the same files. Test-only: the
// Worker itself names the files only through @polyphony/site-shell.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { clientIdentity } from "../../src/domain/oauth/client_identity.ts";
import { pageHeaders } from "../../src/domain/pages/headers.ts";
import { type PageAssets, type SignInForm, renderSignIn } from "../../src/domain/pages/pages.ts";
import { HTML_ROUTES, pageRegistry } from "../../src/domain/pages/registry.ts";
import { renderConfirm } from "../../src/domain/pages/confirm.ts";
import { type ConnectPage, renderConnect } from "../../src/domain/pages/connect.ts";
import { OWNER_CODE_ACTION } from "../../src/domain/pages/owner_code.ts";
import { renderAuthenticatorSetup, renderGrants, renderGrantsSignIn } from "../../src/domain/pages/grants.ts";
import { setupQr } from "../../src/shell/grants_view/qr.ts";
import type { GrantRow } from "../../src/domain/grants_view/grants_view.ts";

export const ASSETS_DIR = fileURLToPath(new URL("../../../overture/public/connect/assets/", import.meta.url));

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(`${ASSETS_DIR}${file}`)).digest("base64")}`;

const assets: PageAssets = {
  tokens: { href: "/assets/tokens.css", integrity: sri("tokens.css") },
  site: { href: "/assets/overture.css", integrity: sri("overture.css") },
  accent: { href: "/assets/accent.js", integrity: sri("accent.js") },
};

const shell = { siteName: "Example Site", assets };
const longShell = { siteName: "An Example Site With A Rather Long Name For Phone Widths", assets };
/** For a page's third sample: the testkit wants every sample's title to be its own, and the title names the site. */
const otherShell = { siteName: "Another Example Site", assets };
const form: SignInForm = { action: "/oauth/authorize", email: "", linkLifetime: 900, privacyHref: "https://example.test/privacy" };

/** The sign-in form's own check for the a11y run: empty or not shaped like an address. */
function respond(_path: string, body: URLSearchParams): string {
  const email = body.get("email") ?? "";
  const error = email.trim() === "" ? "email-missing" : "email-invalid";
  return renderSignIn({ ...shell, form: { ...form, email, error } });
}

/** A sample life for the Owner's own pages, in seconds. */
const OWNER_PAGES_LIFE = 12 * 60 * 60;
const grantsForm: SignInForm = { ...form, action: "/oauth/grants", purpose: "grants" };

/** The Grants page's email form, checked the same way (FER-0005). */
function respondGrants(_path: string, body: URLSearchParams): string {
  const email = body.get("email") ?? "";
  const error = email.trim() === "" ? "email-missing" : "email-invalid";
  return renderGrantsSignIn({ ...shell, form: { ...grantsForm, email, error } });
}

const DOCUMENT = "https://client.example.test/client.json";
const LONG_DOCUMENT = "https://a-rather-long-subdomain.client-example-host.example.test/client.json";
const REGISTERED = "fixture-registered-client";
const DEVICE = "127.0.0.1:33418";

const AGENTS = ["fugue:read", "fugue:read_private", "fugue:write", "repertoire:propose", "repertoire:read", "repertoire:shelf", "tonic:read"];
/** The Owner's screen (FER-0026) for an agent app: the set's sentence and the code. */
export const connectAgents: ConnectPage = { ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: clientIdentity(DOCUMENT, "client.example.test"), kind: "agents", scopes: AGENTS, action: "/oauth/link/sample" };

// A request that waits for a right code. Going back to this device (FER-0014): its box shows above the code.
const waiting: ConnectPage = { ...shell, clientLabel: "Fixture Client", redirectHost: DEVICE, identity: clientIdentity(REGISTERED, DEVICE), kind: "private", scopes: ["fugue:write"], action: OWNER_CODE_ACTION, waits: 600, request: "ab".repeat(32) };

/** The Owner's screen (FER-0007, FER-0026): a wrong code shows the error summary. */
function respondOwnerCode(_path: string, body: URLSearchParams): string {
  return renderConnect({ ...waiting, problem: "refused", typed: body.get("code") ?? "" });
}

/** The Owner's screen posted without a code. */
function respondConnect(_path: string, body: URLSearchParams): string {
  return renderConnect({ ...connectAgents, problem: "code-missing", typed: body.get("code") ?? "" });
}

const confirm = { sentence: "Publish 7 Lessons, 6 of them for everyone. Turn down 2.", reference: "r".repeat(43), lifetime: 600 };

/** The confirm page (FER-0013): a wrong code shows the error summary. */
function respondConfirm(_path: string, body: URLSearchParams): string {
  return renderConfirm({ ...shell, ...confirm, error: "refused", typed: body.get("code") ?? "" });
}

/** The Owner's code step on the Grants page (FER-0005 PR 4a): a wrong code shows the error summary. */
function respondOwnerStep(_path: string, body: URLSearchParams): string {
  return renderGrants({ ...shell, rows: [], status: null, more: false, owner: { kind: "step", error: "refused", typed: body.get("code") ?? "" } });
}

/** The backup form on the Owner's verified Grants page (FER-0008 PR 4): a wrong code shows the error summary. */
function respondBackup(_path: string, body: URLSearchParams): string {
  return renderGrants({ ...shell, rows: [], status: null, more: false, owner: { kind: "all", others: [], more: false, backup: { live: true, unspent: 2, error: "refused", typed: body.get("code") ?? "" } } });
}

/** The mailed code's form on the verified view (FER-0019): another shape shows the error summary and keeps what was typed. */
function respondInboxCode(_path: string, body: URLSearchParams): string {
  return renderGrants({ ...shell, rows: [], status: null, more: false, owner: { kind: "all", others: [], more: false, inbox: { purpose: "authenticator", beganWith: "totp", mails: { used: 1, most: 3 }, problem: { kind: "shape" }, typed: body.get("code") ?? "" } } });
}

/** The confirm form on a new authenticator's setup page (FER-0012): a wrong code shows the error summary and the form alone. */
function respondAuthenticator(_path: string, body: URLSearchParams): string {
  return renderAuthenticatorSetup({ ...shell, error: "refused", typed: body.get("code") ?? "" });
}

const T = 1_800_000_000;
const rows: readonly GrantRow[] = [
  { grantId: "g1", client: "Fixture Client", scopes: ["echo:read"], grantedAt: T - 86_400, expiresAt: T + 86_400, lastUsedAt: T - 60, state: "active", endedAt: null },
  { grantId: "g2", client: "A Fixture Client With A Long Descriptive Name", scopes: ["echo:read", "tonic:read", "fugue:read"], grantedAt: T - 7 * 86_400, expiresAt: T + 86_400, lastUsedAt: null, state: "active", endedAt: null },
  { grantId: "g3", client: "Revoked Client", scopes: ["echo:read"], grantedAt: T - 9 * 86_400, expiresAt: T - 86_400, lastUsedAt: null, state: "revoked", endedAt: T - 2 * 86_400 },
  { grantId: "g5", client: "Agents Client", scopes: AGENTS, forAgents: true, grantedAt: T - 86_400, expiresAt: T + 86_400, lastUsedAt: T - 60, state: "active", endedAt: null },
  { grantId: "g4", client: "Old Client", scopes: ["echo:read"], grantedAt: T - 30 * 86_400, expiresAt: null, lastUsedAt: null, state: "ended", endedAt: null },
];

export const fermataSite = {
  name: "fermata",
  registry: pageRegistry,
  samples: {
    "/oauth/authorize": [{ ...shell, form }, { ...longShell, form: { ...form, email: "someone@example.test" } }],
    "/oauth/authorize/sent": [{ ...shell, linkLifetime: 900 }],
    "/oauth/link/consent": [
      { ...shell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: clientIdentity(REGISTERED, "client.example.test"), scopes: ["echo:read"], action: "/oauth/link/sample" },
      { ...longShell, clientLabel: "A Fixture Client With A Long Descriptive Name", redirectHost: "a-rather-long-subdomain.client-example-host.example.test", identity: clientIdentity(LONG_DOCUMENT, "a-rather-long-subdomain.client-example-host.example.test"), scopes: ["echo:read", "tonic:read", "fugue:read"], action: "/oauth/link/sample" },
      // Going back to this device (FER-0014): its box.
      { ...otherShell, clientLabel: "Fixture Client", redirectHost: DEVICE, identity: clientIdentity(DOCUMENT, DEVICE), scopes: ["echo:read"], action: "/oauth/link/sample" },
    ],
    "/oauth/link/connect": [
      connectAgents,
      // Every part at once: many phrases, a long name, the code and this device's box.
      { ...longShell, clientLabel: "A Fixture Client With A Long Descriptive Name", redirectHost: DEVICE, identity: clientIdentity(REGISTERED, DEVICE), kind: "private", scopes: ["fugue:read_private", "fugue:write", "repertoire:curate", "tonic:write"], action: "/oauth/link/sample" },
      { ...otherShell, clientLabel: "Fixture Client", redirectHost: "client.example.test", identity: clientIdentity(REGISTERED, "client.example.test"), kind: "plain", scopes: ["echo:read"], action: "/oauth/link/sample" },
    ],
    "/oauth/link/used": [{ ...shell, form: { ...form, email: "someone@example.test" } }],
    "/oauth/link/expired": [{ ...shell, form: { ...form, email: "someone@example.test" } }],
    "/oauth/link/other-browser": [shell],
    "/oauth/link/start-again": [shell],
    "/oauth/grants": [
      { ...shell, form: grantsForm },
      // The Grants session is over and the Owner's own isn't (FER-0013): the page also offers to sign out.
      { ...longShell, form: grantsForm, ownerSession: true as const },
    ],
    "/oauth/grants/sent": [{ ...shell, linkLifetime: 900 }],
    // No status: a status takes focus on load, like the error summary.
    "/oauth/grants/list": [
      { ...shell, rows, status: null, more: false },
      { ...longShell, rows: [], status: null, more: true },
    ],
    "/oauth/grants/owner": [{ ...shell, rows: [], status: null, more: false, owner: { kind: "step" as const } }, { ...longShell, rows: [], status: null, more: false, owner: { kind: "step" as const, pages: { state: "signed_out" as const, life: OWNER_PAGES_LIFE } } }],
    "/oauth/grants/backup-codes": [
      { ...shell, rows: [], status: null, more: false, owner: { kind: "all" as const, others: [], more: false, backup: { live: false, unspent: 0 }, authenticator: { source: "deploy" as const, since: null }, pages: { state: "signed_out" as const, life: OWNER_PAGES_LIFE } } },
      // The verified view always carries the backup section, so the all-Grants sample lives here.
      {
        ...longShell,
        rows,
        status: null,
        more: false,
        owner: {
          kind: "all" as const,
          others: [{ email: "someone@example.test", rows, more: false }, { email: "a-rather-long-address-for-wrapping@a-long-subdomain.example.test", rows: [], more: true }],
          more: true,
          backup: { live: true, unspent: 2 },
          pages: { state: "signed_in" as const, life: OWNER_PAGES_LIFE },
        },
      },
    ],
    // Synthetic codes in the backup alphabet, for the a11y run only.
    "/oauth/grants/backup-codes/shown": [
      { ...shell, codes: Array.from({ length: 10 }, (_, i) => ["ABCD", "EFGH", "JKLM", `NPQ${"ABCDEFGHJK"[i] ?? "A"}`].join("-")) },
      { ...longShell, codes: Array.from({ length: 10 }, (_, i) => ["WXYZ", "2345", "67AB", `CDE${"ABCDEFGHJK"[i] ?? "A"}`].join("-")) },
    ],
    // A synthetic setup key, for the a11y run only (FER-0012); then the form alone, as after a wrong code. The wrong code's
    // error summary is checked by the form flow and the wait status is left out: both take focus on load (FU-803).
    "/oauth/grants/authenticator": [{ ...shell, secret: "A".repeat(32), qr: setupQr("Example Site", "A".repeat(32)) }, { ...longShell }],
    "/oauth/grants/authenticator/confirm": [{ ...shell }, { ...longShell, codes: Array.from({ length: 10 }, (_, i) => ["WXYZ", "2345", "67AB", `CDE${"ABCDEFGHJK"[i] ?? "A"}`].join("-")) }],
    // The verified view while a new authenticator waits for the mailed code (FER-0019), begun with a backup code; and the page for a code that can't be used.
    "/oauth/grants/inbox-code": [{ ...shell, rows: [], status: null, more: false, owner: { kind: "all" as const, others: [], more: false, backup: { live: true, unspent: 9 }, authenticator: { source: "deploy" as const, since: null }, inbox: { purpose: "authenticator" as const, beganWith: "backup" as const, mails: { used: 2, most: 3 } } } },
      // Backup codes, with all three mails used and Lockdown on. The unsent mail's notice is left out: it takes focus on load (FU-803).
      { ...longShell, rows: [], status: null, more: false, owner: { kind: "all" as const, others: [], more: false, backup: { live: true, unspent: 2 }, lockdown: { on: true, since: T }, inbox: { purpose: "backup_codes" as const, beganWith: "totp" as const, mails: { used: 3, most: 3 } } } }],
    "/oauth/grants/inbox-code/ended": [{ ...shell }],
    "/oauth/link/open-grants": [{ ...shell, action: "/oauth/link/sample" }],
    "/oauth/confirm": [{ ...shell, ...confirm }, { ...longShell, ...confirm, sentence: "Publish 999 Lessons, 998 of them for everyone. Turn down 999." }],
    "/oauth/confirm/signed-out": [{ ...shell }],
    "/oauth/confirm/ended": [{ ...shell, reason: "none" as const }, { ...longShell, reason: "late" as const }, { ...otherShell, reason: "locked" as const }],
    "/oauth/owner-grant": [waiting, { ...longShell, clientLabel: "A Fixture Client With A Long Descriptive Name", redirectHost: "a-rather-long-subdomain.client-example-host.example.test", identity: clientIdentity(LONG_DOCUMENT, "a-rather-long-subdomain.client-example-host.example.test"), kind: "private" as const, scopes: ["fugue:write", "tonic:write"], action: OWNER_CODE_ACTION, waits: 600, request: "ab".repeat(32) }],
    "/oauth/owner-grant/waiting": [{ ...shell, lifetime: 600 }],
    "/oauth/owner-grant/ended": [{ ...shell, reason: "denied" }, { ...longShell, reason: "expired" }],
  },
  htmlRoutes: HTML_ROUTES,
  headers: pageHeaders(true),
  assetsDir: ASSETS_DIR,
  // Overture's accent set and storage key (D-88), which accent.js reads.
  accents: ["indigo", "blue", "sky", "violet", "orange"],
  accentStorageKey: "overture-accent",
  forms: [
    { path: "/oauth/authorize", form: "form", invalid: { email: "not-an-address" }, respond },
    { path: "/oauth/grants", form: "form", invalid: { email: "not-an-address" }, respond: respondGrants },
    { path: "/oauth/confirm", form: 'form[aria-label="Confirm with a code"]', invalid: { code: "12" }, respond: respondConfirm },
    { path: "/oauth/link/connect", form: "form", invalid: { code: "" }, respond: respondConnect, action: "/oauth/link/sample" },
    { path: "/oauth/owner-grant", form: "form", invalid: { code: "12" }, respond: respondOwnerCode },
    { path: "/oauth/grants/owner", form: "form", invalid: { code: "12" }, respond: respondOwnerStep },
    { path: "/oauth/grants/backup-codes", form: 'form[aria-label="Make new backup codes"]', invalid: { code: "12" }, respond: respondBackup },
    { path: "/oauth/grants/authenticator", form: 'form[aria-label="Confirm your new authenticator"]', invalid: { code: "12" }, respond: respondAuthenticator, action: "/oauth/grants/authenticator/confirm" },
    { path: "/oauth/grants/inbox-code", form: 'form[aria-label="Enter the code we emailed you"]', invalid: { code: "12" }, respond: respondInboxCode },
  ],
  chats: [],
};
