// Fermata's log lines, through @polyphony/logging (OPS-0004, D-305): a closed
// list of outcomes and the logger's narrow fields only. Never a token, code,
// verifier, email or anything a client sent (security: secrets never leak).
import { type Logger, logger } from "@polyphony/logging";

/** Lines for something Fermata can't serve, or failed at: through `problem`, so Workers Issues groups them. */
export const PROBLEMS = [
  "startup_refused",
  "access_unavailable",
  "pages_unconfigured",
  "sign_in_unconfigured",
  "authority_check_failed",
  "authority_end_read_failed",
  "authorize_locked",
  "lockdown_read_failed",
  "lockdown_switch_failed",
  "lockdown_alert_failed",
  "lockdown_revoke_failed",
  "authorize_complete_failed",
  "end_entry_failed",
  "end_entry_read_failed",
  "grant_record_failed",
  "grants_list_failed",
  "grants_backup_failed",
  "grants_authenticator_failed",
  "grants_inbox_code_failed",
  "grants_owner_step_failed",
  "grants_read_failed",
  "grants_revoke_library_failed",
  "forget_failed",
  "forget_revoke_failed",
  "grants_session_failed",
  "grants_session_read_failed",
  "grants_sign_out_failed",
  "last_used_record_failed",
  "link_consume_failed",
  "link_read_failed",
  "link_state_failed",
  "oauth_network_limit_unavailable",
  "owner_alert_failed",
  "owner_alert_mail_failed",
  "owner_confirm_failed",
  "owner_grant_audit_failed",
  "owner_grant_complete_failed",
  "owner_grant_end_failed",
  "owner_grant_hold_failed",
  "owner_grant_read_failed",
  "owner_grant_release_failed",
  "owner_grant_locked",
  "owner_notice_failed",
  "owner_notice_mail_failed",
  "owner_grant_other_screen",
  "owner_pages_failed",
  "owner_session_failed",
  "owner_totp_unavailable",
  "refresh_grant_read_failed",
  "refresh_record_failed",
  "refresh_retire_failed",
  "refresh_reuse_check_failed",
  "refresh_reuse_revoke_failed",
  "retention_failed",
  "safety_log_failed",
  "sign_in_mail_failed",
  "sign_in_store_failed",
  "sign_in_volume_failed",
  "subject_record_failed",
  "token_request_failed",
] as const;

/** Lines for what Fermata refused or did on purpose. */
export const EVENTS = [
  "access_refused",
  "oauth_error",
  "oauth_network_limited",
  "authorize_refused",
  "authorize_client_unresolved",
  "grants_backup_asked",
  "grants_backup_made",
  "grants_backup_unavailable",
  "grants_authenticator_asked",
  "grants_authenticator_started",
  "grants_inbox_code_again",
  "grants_inbox_code_cancelled",
  "grants_inbox_code_mail_failed",
  "grants_inbox_code_refused",
  "grants_authenticator_enrolled",
  "grants_authenticator_unavailable",
  "grants_cross_site",
  "grants_owner_denied",
  "grants_owner_step_lost",
  "grants_owner_verified",
  "link_cross_site",
  "lockdown_refused",
  "lockdown_pressed",
  "lockdown_cleared",
  "lockdown_revoked_all",
  "grants_forgotten",
  "owner_alert_digested",
  "owner_alert_refused",
  "owner_alert_sent",
  "owner_confirm_cross_site",
  "owner_confirm_denied",
  "owner_confirm_lost",
  "owner_confirmed",
  "owner_grant_cross_site",
  "owner_grant_denied",
  "owner_grant_ended",
  "owner_grant_held",
  "owner_grant_not_held",
  "owner_grant_released",
  "owner_grant_waiting",
  "refresh_reused",
  "retention_ran",
  "sign_in_address_refused",
  "sign_in_cross_site",
  "sign_in_email_limited",
  "sign_in_owner_capped",
  "sign_in_ip_limited",
  "sign_in_mail_refused",
  "sign_in_mail_sent",
  "sign_in_not_allowlisted",
  "sign_in_turnstile_failed",
  "sign_in_volume_jumped",
] as const;

export type FermataProblem = (typeof PROBLEMS)[number];
export type FermataEvent = (typeof EVENTS)[number];
export type FermataOutcome = FermataProblem | FermataEvent;
export type FermataLog = Logger<FermataOutcome>;

const OUTCOMES: readonly FermataOutcome[] = [...PROBLEMS, ...EVENTS];
const problems: ReadonlySet<string> = new Set(PROBLEMS);

/** Fermata's logger for a deploy's POLYPHONY_ENVIRONMENT (the logger writes "invalid" for anything else). */
export function fermataLog(environment: unknown): FermataLog {
  return logger({ worker: "fermata", environment, outcomes: OUTCOMES });
}

/** The logger for a Worker env object, when no started Fermata is at hand. */
export const fermataLogFor = (env: Readonly<Record<string, unknown>>): FermataLog => fermataLog(env["POLYPHONY_ENVIRONMENT"]);

/** One line for an outcome Fermata names, through `problem` when it can't serve. */
export function logFermata(log: FermataLog, outcome: FermataOutcome): void {
  if (problems.has(outcome)) log.problem(outcome);
  else log.event(outcome);
}

/** One line naming settings Fermata can't serve without (their names, never their values) as the reason. */
export function logFermataSettings(log: FermataLog, outcome: FermataProblem, settings: readonly string[]): void {
  log.problem(outcome, { reason: settings.join(":") });
}

/** One line for a request staging's Access gate refused (FER-0014), with the gate's fixed reason: a problem when the certs can't be had, since then staging's Fermata refuses everyone. */
export function logAccessRefusal(log: FermataLog, reason: string): void {
  if (reason === "access:certs") log.problem("access_unavailable", { reason });
  else log.event("access_refused", { reason });
}

const MAIL_CODE = /^E_[A-Z_]{1,30}$/;

/** One line for a failure that came with a service's error code (Email Service's E_*); anything else is "other". */
export function logFermataCode(log: FermataLog, outcome: FermataProblem, code: unknown): void {
  log.problem(outcome, { reason: typeof code === "string" && MAIL_CODE.test(code) ? code : "other" });
}

export type OAuthErrorReport = { readonly code: string; readonly status: number; readonly internal: { readonly category: string; readonly reason: string } };

/** One line for an OAuth error the library reported: its category, reason and code as the reason, and its status. */
export function logOAuthError(log: FermataLog, e: OAuthErrorReport): void {
  const fields = { reason: [e.internal?.category, e.internal?.reason, e.code].map((s) => (typeof s === "string" ? s : "other")).join(":"), status: e.status };
  // A server-side failure (5xx, e.g. temporarily_unavailable) goes through problem, so Workers Issues still groups it.
  if (typeof e.status === "number" && e.status >= 500) log.problem("oauth_error", fields);
  else log.event("oauth_error", fields);
}
