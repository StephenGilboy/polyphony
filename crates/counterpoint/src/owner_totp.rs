//! The Owner code rules (FER-0007, D-34): which TOTP steps a code may match,
//! when a matched code releases a Pending owner grant, the per-Owner hourly
//! lockout, the shape of a code and when a Pending owner grant expires. Also
//! what an Owner code may do by itself, and what takes a code from the
//! Owner's inbox as well (FER-0019, D-441).
//!
//! Pure: the shell computes the HMAC for each candidate step (Web Crypto,
//! a non-extractable key) and reports which step, if any, matched, how many
//! failed codes it counted in the last hour and the last step it consumed.
//! Every access decision is made here, never in TypeScript (D-30).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::claims::UnixSeconds;
use crate::error::CounterpointError;
use crate::lockdown::LockdownState;
use crate::owner_session::{ConfirmationKind, OWNER_CLOCK_SKEW_SECS};

/// Seconds per TOTP step (RFC 6238's default).
pub const STEP_SECS: u64 = 30;
/// Steps accepted either side of the current one (RFC 6238 §5.2: at most one).
pub const WINDOW: u64 = 1;
/// Failed Owner codes in an hour that lock every release for the Owner.
pub const MAX_FAILED_CODES: u8 = 5;
/// The window the failed-code count covers: the last hour (D-34).
pub const FAILED_CODE_WINDOW_SECS: u64 = 60 * 60;
/// How long a Pending owner grant waits for a code.
pub const PENDING_LIFETIME_SECS: u64 = 600;
/// How long an Owner alert window lasts from the alert sent at once that
/// opens it (D-331): later holds and locked attempts join its digest.
pub const ALERT_WINDOW_SECS: u64 = 24 * 60 * 60;
/// Digits in an Owner code.
pub const CODE_DIGITS: usize = 6;

/// A TOTP time step: floor(Unix seconds / 30). JSON: an integer.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(transparent)]
pub struct TotpStep(pub u64);

impl TotpStep {
    /// The step `now` falls in.
    pub fn at(now: UnixSeconds) -> TotpStep {
        TotpStep(now.get() / STEP_SECS)
    }
}

/// The steps a code entered at `now` may match: the one before, the current
/// one and the one after. At step 0 the one before is step 0 again.
pub fn candidate_steps(now: UnixSeconds) -> [TotpStep; 3] {
    let s = TotpStep::at(now).0;
    [
        TotpStep(s.saturating_sub(WINDOW)),
        TotpStep(s),
        TotpStep(s.saturating_add(WINDOW)),
    ]
}

/// Whether the shell may evaluate a code at all, given the failed codes
/// already counted for the Owner in the last hour.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum OwnerAttempt {
    /// Under the limit: reserve the attempt and evaluate the code.
    Evaluate,
    /// The Owner is locked out for the rest of the hour: the code is never
    /// evaluated.
    Locked,
}

/// Whether a code may be evaluated after `failed_this_hour` failures.
pub fn attempt_allowed(failed_this_hour: u8) -> OwnerAttempt {
    if failed_this_hour >= MAX_FAILED_CODES {
        OwnerAttempt::Locked
    } else {
        OwnerAttempt::Evaluate
    }
}

/// What a submitted Owner code does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind")]
pub enum CodeDecision {
    /// The code matched a step after the last one used: release, and
    /// consume `step`.
    Release {
        /// The step to record as used.
        step: TotpStep,
    },
    /// No match, a step already used, or a malformed code: a failure that
    /// leaves the Owner under the limit.
    Refuse,
    /// The failure that reaches the limit: end the Pending owner grant and
    /// alert the Owner at once.
    Deny,
    /// The Owner was already locked out: nothing is evaluated or released.
    Locked,
}

/// What a code does: `matched` is the step the shell found among
/// [`candidate_steps`] (None for no match or a malformed code),
/// `last_used` the Owner's last consumed step and `failed_before` the failed
/// codes counted in the last hour before this one.
pub fn accept_code(
    matched: Option<TotpStep>,
    last_used: Option<TotpStep>,
    failed_before: u8,
) -> CodeDecision {
    if attempt_allowed(failed_before) == OwnerAttempt::Locked {
        return CodeDecision::Locked;
    }
    match matched {
        Some(step) if last_used.is_none_or(|used| step > used) => CodeDecision::Release { step },
        _ if failed_before.saturating_add(1) >= MAX_FAILED_CODES => CodeDecision::Deny,
        _ => CodeDecision::Refuse,
    }
}

/// The failed codes that count at `now` are those made after this time:
/// the last hour, never before the epoch.
pub fn failure_window_start(now: UnixSeconds) -> UnixSeconds {
    UnixSeconds::try_from(now.get().saturating_sub(FAILED_CODE_WINDOW_SECS)).unwrap_or(now)
}

/// An Owner alert window that opened after this time is still open at
/// `now`: the last 24 hours, never before the epoch.
pub fn alert_window_since(now: UnixSeconds) -> UnixSeconds {
    UnixSeconds::try_from(now.get().saturating_sub(ALERT_WINDOW_SECS)).unwrap_or(now)
}

/// Whether `code` is exactly six ASCII digits: no spaces, no other digits.
pub fn code_well_formed(code: &str) -> bool {
    code.len() == CODE_DIGITS && code.bytes().all(|b| b.is_ascii_digit())
}

/// Whether a Pending owner grant created at `created_at` has expired at
/// `now`: at exactly ten minutes it has.
pub fn pending_expired(created_at: UnixSeconds, now: UnixSeconds) -> bool {
    now.get().saturating_sub(created_at.get()) >= PENDING_LIFETIME_SECS
}

/// Which TOTP secret checks Owner codes (FER-0012, D-374).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum OwnerTotpSource {
    /// The deploy's `OWNER_TOTP_SECRET`: no Live enrolment, or one a newer
    /// deploy secret outranks (the bootstrap reset).
    Deploy,
    /// The Live enrolment Fermata holds: it was made over the deploy secret
    /// in force now. If the shell can't unseal it, no code is checked (fail
    /// closed); it never falls back to the deploy secret.
    Stored,
    /// No deploy secret: Private scopes are refused (D-330), whatever is
    /// stored.
    Absent,
}

/// A SHA-256 fingerprint as the shell writes it: 64 lower-case hex.
fn fingerprint_well_formed(fp: &str) -> bool {
    fp.len() == 64
        && fp
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Which secret checks Owner codes: `deploy_fingerprint` is the fingerprint
/// of the deploy secret in force (None when it is absent or malformed),
/// `live_replaces` the fingerprint the Live enrolment recorded when it was
/// made (None for no Live enrolment). The stored secret is used only when
/// the two are exactly the same; any other deploy secret outranks it.
pub fn owner_totp_source(
    deploy_fingerprint: Option<&str>,
    live_replaces: Option<&str>,
) -> OwnerTotpSource {
    let Some(deploy) = deploy_fingerprint.filter(|d| fingerprint_well_formed(d)) else {
        return OwnerTotpSource::Absent;
    };
    match live_replaces {
        Some(live) if live == deploy => OwnerTotpSource::Stored,
        _ => OwnerTotpSource::Deploy,
    }
}

// ------------------------------------------------ the mailed code (FER-0019)

/// Something that can be used again to pass an Owner step (D-441): a closed
/// list. Only a used-up Held owner request makes one, so each takes a code
/// from the Owner's inbox. An Owner session or a Grant is not one. JSON: its
/// `snake_case` name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum OwnerProof {
    /// A new authenticator (FER-0012).
    Authenticator,
    /// A new set of backup codes (FER-0008).
    BackupCodes,
}

impl TryFrom<&str> for OwnerProof {
    type Error = CounterpointError;

    /// An Owner proof by its JSON name; any other name is refused.
    fn try_from(name: &str) -> Result<Self, Self::Error> {
        match name {
            "authenticator" => Ok(Self::Authenticator),
            "backup_codes" => Ok(Self::BackupCodes),
            _ => Err(CounterpointError::invalid_name("OwnerProof", name)),
        }
    }
}

/// Which kind of Owner step began a Held owner request: a closed list, asked
/// when a row is written and when it is read (D-441). It decides whether a
/// new authenticator also replaces the backup codes. JSON: its `snake_case`
/// name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RequestBegan {
    /// A code from the Owner's authenticator.
    Totp,
    /// A backup code.
    Backup,
}

impl TryFrom<&str> for RequestBegan {
    type Error = CounterpointError;

    /// A kind of step by its JSON name; any other name is refused.
    fn try_from(name: &str) -> Result<Self, Self::Error> {
        match name {
            "totp" => Ok(Self::Totp),
            "backup" => Ok(Self::Backup),
            _ => Err(CounterpointError::invalid_name("RequestBegan", name)),
        }
    }
}

/// Everything an Owner code does: a closed list. JSON: its `snake_case`
/// name, or `{"confirm": kind}`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum OwnerCodeUse {
    /// The Owner's step on the Grants page (D-326).
    OwnerStep,
    /// Releasing a Pending owner grant (D-34).
    ReleaseGrant,
    /// Turning Lockdown on or off (D-37).
    SwitchLockdown,
    /// Starting a new authenticator (D-374).
    NewAuthenticator,
    /// Confirming one, with a code from it. The one it confirms was made with
    /// an inbox code already.
    ConfirmAuthenticator,
    /// Making a new set of backup codes (D-36).
    NewBackupCodes,
    /// Confirming one thing on the Owner's own pages (D-426).
    Confirm(ConfirmationKind),
}

impl OwnerCodeUse {
    /// A use by its JSON name, with the Confirmation's kind for `confirm`
    /// and for no other. Anything else is refused.
    pub fn from_names(name: &str, kind: Option<&str>) -> Result<Self, CounterpointError> {
        match (name, kind) {
            ("owner_step", None) => Ok(Self::OwnerStep),
            ("release_grant", None) => Ok(Self::ReleaseGrant),
            ("switch_lockdown", None) => Ok(Self::SwitchLockdown),
            ("new_authenticator", None) => Ok(Self::NewAuthenticator),
            ("confirm_authenticator", None) => Ok(Self::ConfirmAuthenticator),
            ("new_backup_codes", None) => Ok(Self::NewBackupCodes),
            ("confirm", Some(kind)) => ConfirmationKind::try_from(kind).map(Self::Confirm),
            _ => Err(CounterpointError::invalid_name("OwnerCodeUse", name)),
        }
    }
}

/// The Owner proof this use would make, which takes an inbox code first;
/// `None` for a use that makes none and goes on as it does (D-441). Every
/// use and every kind of Confirmation is named here, so a new one doesn't
/// compile until someone answers for it.
pub fn needs_inbox(code_use: OwnerCodeUse) -> Option<OwnerProof> {
    use OwnerCodeUse as U;
    match code_use {
        U::NewAuthenticator => Some(OwnerProof::Authenticator),
        U::NewBackupCodes => Some(OwnerProof::BackupCodes),
        U::OwnerStep
        | U::ReleaseGrant
        | U::SwitchLockdown
        | U::ConfirmAuthenticator
        | U::Confirm(ConfirmationKind::LessonsReview) => None,
    }
}

/// Inbox codes tried for one Held owner request, over all its mails.
pub const MAX_INBOX_TRIES: u8 = 5;
/// Mails sent for one Held owner request, the first included. Another one
/// starts neither its ten minutes nor its tries over.
pub const MAX_INBOX_MAILS: u8 = 3;
/// Characters in an inbox code: 8 of a backup code's alphabet, 40 bits.
pub const INBOX_CODE_CHARS: usize = 8;

/// A Held owner request as its row holds it: an Owner code was right, and
/// nothing is made until the code mailed for it is typed.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeldRequest {
    /// When the Owner code was entered. Never moves.
    pub created_at: UnixSeconds,
    /// Whether it is over: it made its one thing, or something ended it.
    pub used: bool,
    /// Inbox codes tried so far, without the one being typed now.
    pub tries: u8,
    /// The newest Lockdown press when it was made, 0 for none.
    pub mark: u64,
    /// The fingerprint of the deploy secret in force when it was made.
    pub fingerprint: String,
}

/// Where a Held owner request stands. JSON: its name. The Owner is told only
/// whether it is `Open`; the reasons are for tests and logs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum HeldRequestState {
    /// An inbox code may be tried.
    Open,
    /// It made its one thing, or something ended it.
    Used,
    /// Ten minutes since it was made, or made after now.
    Expired,
    /// Every try is used up.
    NoTriesLeft,
    /// Lockdown was pressed since, whether or not it is off again.
    LockedSince,
    /// Another deploy secret is in force: the bootstrap reset outranks it
    /// (D-374 rule 4).
    Outranked,
}

/// Where `request` stands at `now`, asked before a try is counted.
/// `deploy_fingerprint` is the fingerprint of the deploy secret in force.
///
/// It compares the newest press itself, and not through
/// [`crate::lockdown_mark`], which answers nothing while Lockdown is on: a
/// request made during Lockdown must work (D-374 rule 5).
pub fn held_request_state(
    request: &HeldRequest,
    deploy_fingerprint: Option<&str>,
    lockdown: &LockdownState,
    now: UnixSeconds,
) -> HeldRequestState {
    use HeldRequestState as S;
    let newest_press = match lockdown {
        LockdownState::Never => Some(0),
        LockdownState::Off { mark, .. } | LockdownState::On { mark, .. } => Some(*mark),
        LockdownState::Unknown => None,
    };
    let (made, now) = (request.created_at.get(), now.get());
    let ahead = made > now.saturating_add(OWNER_CLOCK_SKEW_SECS);
    if request.used {
        S::Used
    } else if ahead || now.saturating_sub(made) >= PENDING_LIFETIME_SECS {
        S::Expired
    } else if request.tries >= MAX_INBOX_TRIES {
        S::NoTriesLeft
    } else if newest_press != Some(request.mark) {
        S::LockedSince
    } else if !fingerprint_well_formed(&request.fingerprint)
        || deploy_fingerprint != Some(request.fingerprint.as_str())
    {
        S::Outranked
    } else {
        S::Open
    }
}

/// What a typed inbox code does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind")]
pub enum InboxTry {
    /// It is the request's newest code: use the request up and make its thing.
    Make,
    /// A wrong code; this many tries are left.
    Wrong {
        /// Tries left, at least one.
        left: u8,
    },
    /// The wrong code that uses up the last try: the request is over.
    End,
}

/// What a typed inbox code does once its try is counted: `tries` includes
/// it, so the fifth can still be the right one. A try that was never counted,
/// or is past the limit, makes nothing even when it matched.
pub fn inbox_try(tries: u8, matched: bool) -> InboxTry {
    match MAX_INBOX_TRIES.checked_sub(tries) {
        None => InboxTry::End,
        Some(_) if tries == 0 => InboxTry::End,
        Some(_) if matched => InboxTry::Make,
        Some(0) => InboxTry::End,
        Some(left) => InboxTry::Wrong { left },
    }
}

/// A typed inbox code in its one normal form, as it is hashed: ASCII spaces
/// and hyphens dropped, letters upper-cased, then exactly 8 characters of
/// RFC 4648's base32 alphabet. `None` for anything else, which counts no try.
/// No other code is this long, so none passes for another kind.
pub fn normalise_inbox_code(typed: &str) -> Option<String> {
    let kept: String = typed
        .chars()
        .filter(|c| !matches!(c, ' ' | '-'))
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let ok = kept.len() == INBOX_CODE_CHARS
        && kept
            .bytes()
            .all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b));
    ok.then_some(kept)
}

/// An inbox code as the mail shows it, `ABCD-EFGH`; `None` when it isn't one.
pub fn display_inbox_code(code: &str) -> Option<String> {
    let mut shown = normalise_inbox_code(code)?;
    shown.insert(INBOX_CODE_CHARS / 2, '-');
    Some(shown)
}
