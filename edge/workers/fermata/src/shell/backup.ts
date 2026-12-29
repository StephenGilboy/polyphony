// What Fermata copies (OPS-0005, D-396, D-398). Grants and tokens never are:
// a restore must not bring back access that was ended.
import type { Declaration } from "@polyphony/backup";
import { SAFETY_LOG_PREFIX } from "../domain/safety_log/entry.ts";

const LINK = "short-lived: a sign-in link";
const OWNER_CODE = "short-lived: the Owner's sign-in in progress";

export const backup: Declaration = {
  component: "fermata",
  stores: [
    {
      store: "d1",
      kind: "d1",
      binding: "DB",
      tables: ["subjects", "audit_log", "owner_totp_state", "owner_totp_enrolments", "owner_backup_sets", "owner_backup_codes", "lockdown_events"],
      leftOut: {
        sign_in_links: LINK,
        sign_in_link_requests: LINK,
        grants_link_requests: LINK,
        grants_sessions: "short-lived: a session on the Grants page",
        owner_sessions: "short-lived: the Owner's session on their own pages, and a signed-out one must not come back",
        owner_confirmations: "short-lived: what the Owner is about to confirm, and it ends with its session",
        owner_held_requests: "short-lived: a new authenticator or backup codes waiting for a mailed code, and one must not come back",
        pending_owner_grants: OWNER_CODE,
        pending_owner_grant_marks: OWNER_CODE,
        owner_code_failures: OWNER_CODE,
        owner_alerts: "short-lived: an alert's window",
        sign_in_volume_alert: "short-lived: the last alert about a jump in Sign-in mail",
        owner_notices: "short-lived: a change to the blog, until a mail has told the Owner or nothing changed after all",
        owner_notice_mail: "short-lived: when the last mail about the blog went",
        last_used: "about a Grant, and no Grant is restored",
        retired_refresh_tokens: "about a Grant, and no Grant is restored",
      },
    },
    {
      store: "clients",
      kind: "kv",
      binding: "OAUTH_KV",
      // The OAuth library lets an unused client expire.
      mayBeEmpty: true,
      // Anyone can register a client, and one that is lost registers again, so a flood of them must not cost the rest of the copy.
      spareWhenTooLarge: true,
      prefixes: ["client:"],
      leftOut: {
        "grant:": "no Grant is restored",
        "token:": "no token is restored",
        "transaction:": "short-lived: a sign-in in progress",
        "cimd:": "short-lived: a client's own document, fetched again when needed",
        "client-assertion-jti:": "short-lived: a client's signed assertion already used",
        "enterprise-jti:": "short-lived: an enterprise assertion already used (Fermata takes none)",
      },
    },
    {
      store: "safety",
      kind: "r2",
      binding: "SAFETY_LOG",
      prefixes: [SAFETY_LOG_PREFIX],
      // Nothing it records may ever have happened, and entries go after SAFETY_LOG_DAYS.
      mayBeEmpty: true,
      // It can't say what happened after the copy was made, which is what it is for.
      neverRestored: true,
      // So a flood of entries must not cost the rest of the copy.
      spareWhenTooLarge: true,
      leftOut: {},
    },
  ],
  secrets: ["OWNER_TOTP_KEY", "OWNER_BACKUP_PEPPER", "SUBJECT_PEPPER"],
  secretsLeftOut: {
    BACKUP_SIGNING_KEY: "derived from the Owner's recovery key by the deploy (D-397)",
    OWNER_EMAIL: "the deploy's own setting",
    OWNER_TOTP_SECRET: "the deploy's own setting (D-374)",
    SIGN_IN_LINK_KEY: "protects only short-lived links",
    TURNSTILE_SECRET: "the deploy's own setting",
  },
};
