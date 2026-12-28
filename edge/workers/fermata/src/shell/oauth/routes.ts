// Fermata's routes (D-44): the exact paths it serves under its route
// patterns. Anything else that reaches it is 404, never a redirect.
import { LINK_PREFIX } from "../../domain/sign_in/links.ts";
import { OAUTH_PATHS } from "../../domain/oauth/index.ts";
import { OWNER_CODE_ACTION } from "../../domain/pages/owner_code.ts";
import { GRANTS_AUTHENTICATOR_CONFIRM_PATH, GRANTS_AUTHENTICATOR_PATH, GRANTS_BACKUP_PATH, GRANTS_FORGET_PATH, GRANTS_INBOX_AGAIN_PATH, GRANTS_INBOX_CANCEL_PATH, GRANTS_INBOX_CODE_PATH, GRANTS_LOCKDOWN_PATH, GRANTS_OWNER_PATH, GRANTS_PATH, GRANTS_REVOKE_PATH, GRANTS_SIGN_OUT_PATH } from "../../domain/grants_view/grants_view.ts";
import { CONFIRM_PATH } from "../../domain/grants_view/owner_confirmation.ts";

export type Route = "metadata" | "authorize" | "token" | "register" | "link" | "grants" | "grants_sign_out" | "grants_revoke" | "grants_owner" | "grants_backup" | "grants_lockdown" | "grants_forget" | "grants_authenticator" | "grants_authenticator_confirm" | "grants_inbox_code" | "grants_inbox_again" | "grants_inbox_cancel" | "confirm" | "owner_grant" | "not_found";

const BY_PATH: Readonly<Record<string, Route>> = Object.freeze({
  [OAUTH_PATHS.metadata]: "metadata",
  [OAUTH_PATHS.authorize]: "authorize",
  [OAUTH_PATHS.token]: "token",
  [OAUTH_PATHS.register]: "register",
  // The Grants page (FER-0005, D-325).
  [GRANTS_PATH]: "grants",
  [GRANTS_SIGN_OUT_PATH]: "grants_sign_out",
  [GRANTS_REVOKE_PATH]: "grants_revoke",
  [GRANTS_OWNER_PATH]: "grants_owner",
  // A new backup set (FER-0008 PR 4).
  [GRANTS_BACKUP_PATH]: "grants_backup",
  // The panic button and the clear (FER-0009).
  [GRANTS_LOCKDOWN_PATH]: "grants_lockdown",
  // Forget me (FER-0010): seeing and revoking, so Lockdown's gate doesn't list it.
  [GRANTS_FORGET_PATH]: "grants_forget",
  // A new authenticator and its confirm (FER-0012): the Owner's own factor, so Lockdown's gate doesn't list them (D-374 rule 5).
  [GRANTS_AUTHENTICATOR_PATH]: "grants_authenticator",
  [GRANTS_AUTHENTICATOR_CONFIRM_PATH]: "grants_authenticator_confirm",
  // The mailed code for a new authenticator or new backup codes (FER-0019, D-441): the same factors, so Lockdown's gate doesn't list it either.
  [GRANTS_INBOX_CODE_PATH]: "grants_inbox_code",
  [GRANTS_INBOX_AGAIN_PATH]: "grants_inbox_again",
  [GRANTS_INBOX_CANCEL_PATH]: "grants_inbox_cancel",
  // The Owner's confirm page (FER-0013, D-426): a 404 while OWNER_PAGES is off. Lockdown's gate doesn't list it, because Lockdown has ended every session it could answer.
  [CONFIRM_PATH]: "confirm",
  // The Owner code (FER-0007, D-34).
  [OWNER_CODE_ACTION]: "owner_grant",
});

/** The route for a URL's path, exactly as sent (no case folding, no decoding). A Sign-in link is one segment under /oauth/link/ (the link page decides what the segment is). */
export function routeOf(url: URL): Route {
  if (url.pathname.startsWith(LINK_PREFIX) && !url.pathname.slice(LINK_PREFIX.length).includes("/")) return "link";
  return Object.hasOwn(BY_PATH, url.pathname) ? (BY_PATH[url.pathname] ?? "not_found") : "not_found";
}
