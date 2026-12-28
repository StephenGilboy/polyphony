// The page registry the a11y checks read (D-121): every page Fermata serves
// as HTML, each at its own path so each is checked. A link's pages are all
// answered at /oauth/link/<token>; the Grants page's list is answered at
// /oauth/grants once a Grants session is live (D-325); the Owner's code step
// and all-Grants view (D-326) are that page too, checked at their own path,
// the verified view at the path its backup form posts to (FER-0008: the
// a11y run answers a form's POST at the page that holds it), and a new
// backup set, shown once, below it. A new authenticator's setup page and
// its done page (FER-0012) are answered at the paths their forms post to; the
// verified view while it waits for a mailed code (FER-0019) is checked at the
// path that form posts to, and the page for a code that can't be used below it.
import { renderConfirm, renderConfirmEnded, renderConfirmSignedOut } from "./confirm.ts";
import { renderConnect } from "./connect.ts";
import { renderOwnerEnded, renderOwnerWaiting } from "./owner_code.ts";
import { renderAuthenticatorDone, renderAuthenticatorSetup, renderBackupCodes, renderGrants, renderGrantsCheckInbox, renderGrantsSignIn, renderInboxCodeEnded, renderOpenGrants } from "./grants.ts";
import { renderCheckInbox, renderConsent, renderExpired, renderOtherBrowser, renderSignIn, renderStartAgain, renderUsed } from "./pages.ts";

export const pageRegistry = [
  { path: "/oauth/authorize", kind: "page", title: "Sign in", render: renderSignIn },
  { path: "/oauth/authorize/sent", kind: "page", title: "Check your inbox", render: renderCheckInbox },
  { path: "/oauth/link/consent", kind: "page", title: "Approve access", render: renderConsent },
  { path: "/oauth/link/connect", kind: "page", title: "Connect an app", render: renderConnect },
  { path: "/oauth/link/used", kind: "page", title: "Link already used", render: renderUsed },
  { path: "/oauth/link/expired", kind: "page", title: "Link expired", render: renderExpired },
  { path: "/oauth/link/other-browser", kind: "page", title: "Other browser", render: renderOtherBrowser },
  { path: "/oauth/link/start-again", kind: "page", title: "Start again", render: renderStartAgain },
  { path: "/oauth/grants", kind: "page", title: "See your connections", render: renderGrantsSignIn },
  { path: "/oauth/grants/sent", kind: "page", title: "Check your inbox for your connections link", render: renderGrantsCheckInbox },
  { path: "/oauth/grants/list", kind: "page", title: "Your connections", render: renderGrants },
  { path: "/oauth/grants/owner", kind: "page", title: "Your connections, site owner", render: renderGrants },
  { path: "/oauth/grants/backup-codes", kind: "page", title: "Your connections and everyone else's", render: renderGrants },
  { path: "/oauth/grants/backup-codes/shown", kind: "page", title: "Your new backup codes", render: renderBackupCodes },
  { path: "/oauth/grants/authenticator", kind: "page", title: "Set up your new authenticator", render: renderAuthenticatorSetup },
  { path: "/oauth/grants/authenticator/confirm", kind: "page", title: "Your new authenticator is set up", render: renderAuthenticatorDone },
  { path: "/oauth/grants/inbox-code", kind: "page", title: "Your connections: enter the code we emailed you", render: renderGrants },
  { path: "/oauth/grants/inbox-code/ended", kind: "page", title: "That code can't be used any more", render: renderInboxCodeEnded },
  { path: "/oauth/link/open-grants", kind: "page", title: "Open your connections", render: renderOpenGrants },
  { path: "/oauth/confirm", kind: "page", title: "Confirm with a code", render: renderConfirm },
  { path: "/oauth/confirm/signed-out", kind: "page", title: "You are not signed in here.", render: renderConfirmSignedOut },
  { path: "/oauth/confirm/ended", kind: "page", title: "There is nothing to confirm here", render: renderConfirmEnded },
  { path: "/oauth/owner-grant", kind: "page", title: "Connect an app: enter a code", render: renderConnect },
  { path: "/oauth/owner-grant/waiting", kind: "page", title: "A request is already waiting", render: renderOwnerWaiting },
  { path: "/oauth/owner-grant/ended", kind: "page", title: "Request ended", render: renderOwnerEnded },
] as const;

export const HTML_ROUTES = pageRegistry.map((p) => p.path);
