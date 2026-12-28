//! The Owner's browser session and Confirmations (FER-0013, D-426): how long
//! a session lives, and what one Owner code on a page confirms.
//!
//! A session shows the Owner their own pages and is never a Grant. A
//! Confirmation is one thing about to happen: a kind from a closed list, a
//! digest of exactly what, and counts said in fixed words. A fresh Owner
//! code confirms it, and it is used once, within ten minutes of opening.
//!
//! Pure: the shell reads the rows and asks; its guarded writes then hold the
//! same steps against two requests at once.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::claims::UnixSeconds;
use crate::digest::Sha256Digest;
use crate::error::CounterpointError;
use crate::lockdown::{LockdownState, may_grant};
use crate::owner_totp::PENDING_LIFETIME_SECS;

/// The longest an Owner session lives, used or not: 12 hours (D-426).
pub const OWNER_SESSION_SECS: u64 = 12 * 3600;

/// An Owner session unused this long has ended: one hour (D-426).
pub const OWNER_SESSION_IDLE_SECS: u64 = 3600;

/// `last_seen` is written at most this often.
pub const LAST_SEEN_INTERVAL_SECS: u64 = 60;

/// How far a time on a row may lie after `now`: two Workers' clocks differ by
/// a little, and another one may have written the row. It also holds between a
/// Confirmation's own steps: a confirm may be written up to this long before
/// the opening, and a use up to this long before the confirm.
pub const OWNER_CLOCK_SKEW_SECS: u64 = 5;

/// The most a Confirmation counts of anything.
pub const MAX_CONFIRMATION_COUNT: u32 = 999;

/// The most bytes of a Confirmation's counts as JSON text.
const MAX_COUNTS_BYTES: usize = 256;

/// An Owner session as its row holds it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OwnerSession {
    /// When it began. Never changes.
    pub created_at: UnixSeconds,
    /// When it was last used, to within [`LAST_SEEN_INTERVAL_SECS`].
    pub last_seen: UnixSeconds,
    /// The Lockdown mark read when it began.
    pub mark: u64,
}

/// Whether the session still works at `now`: within its life, used within
/// the last hour, and no Lockdown on or begun since it started. A start or a
/// last use more than [`OWNER_CLOCK_SKEW_SECS`] after `now` is refused, so an
/// edited row can't stretch a session.
pub fn owner_session_alive(
    session: &OwnerSession,
    now: UnixSeconds,
    lockdown: &LockdownState,
) -> bool {
    within(session.created_at, OWNER_SESSION_SECS, now)
        && within(session.last_seen, OWNER_SESSION_IDLE_SECS, now)
        && may_grant(session.mark, lockdown)
}

/// Whether `to` comes after `from`, or before it by clock skew only.
fn follows(from: UnixSeconds, to: UnixSeconds) -> bool {
    from.get() <= to.get().saturating_add(OWNER_CLOCK_SKEW_SECS)
}

/// Whether `now` lies in the `life` seconds from `from`, clock skew allowed.
fn within(from: UnixSeconds, life: u64, now: UnixSeconds) -> bool {
    follows(from, now) && now.get().saturating_sub(from.get()) < life
}

/// When a session begun at `created_at` ends at the latest.
pub fn owner_session_ends_at(created_at: UnixSeconds) -> Result<UnixSeconds, CounterpointError> {
    UnixSeconds::try_from(created_at.get().saturating_add(OWNER_SESSION_SECS))
}

/// Whether a use at `now` moves `last_seen`: at most once a minute, and
/// never backwards.
pub fn last_seen_due(last_seen: UnixSeconds, now: UnixSeconds) -> bool {
    now.get()
        .checked_sub(last_seen.get())
        .is_some_and(|age| age >= LAST_SEEN_INTERVAL_SECS)
}

/// What a Confirmation can be for: a closed list. A story that needs another
/// kind adds it here, with its words, its counts and where it returns to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ConfirmationKind {
    /// The Owner's marks on the Lessons agents handed in (OVT-0015).
    LessonsReview,
}

impl TryFrom<&str> for ConfirmationKind {
    type Error = CounterpointError;

    /// A kind by its JSON name; any other name is refused.
    fn try_from(name: &str) -> Result<Self, Self::Error> {
        match name {
            "lessons_review" => Ok(Self::LessonsReview),
            _ => Err(CounterpointError::invalid_name("ConfirmationKind", name)),
        }
    }
}

impl ConfirmationKind {
    /// The one path on this site the browser goes to once it is confirmed.
    pub fn return_path(self) -> &'static str {
        match self {
            Self::LessonsReview => "/your/lessons/done",
        }
    }

    /// What will happen, in this kind's fixed words with its counts, or why
    /// the counts aren't this kind's.
    fn sentence(self, counts_json: &str) -> Result<String, CounterpointError> {
        match self {
            Self::LessonsReview => LessonsReviewCounts::read(counts_json).map(|c| c.sentence()),
        }
    }
}

/// What the confirm page shows and where it goes next.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ConfirmationPage {
    /// What will happen, in fixed words and counts only.
    pub sentence: String,
    /// The kind's fixed return path.
    pub return_path: &'static str,
}

/// Checks what a Confirmation is opened with, and says it in words: a listed
/// kind, a SHA-256 digest, and exactly that kind's counts as a JSON object.
/// The shell asks this before it stores one and again before it shows it.
///
/// ```
/// use counterpoint::{Sha256Digest, check_confirmation};
///
/// let digest = Sha256Digest::of(b"the list");
/// let page = check_confirmation(
///     "lessons_review",
///     digest.as_str(),
///     r#"{"publish":7,"for_everyone":6,"turn_down":2}"#,
/// )
/// .unwrap();
/// assert_eq!(page.sentence, "Publish 7 Lessons, 6 of them for everyone. Turn down 2.");
/// ```
pub fn check_confirmation(
    kind: &str,
    digest: &str,
    counts_json: &str,
) -> Result<ConfirmationPage, CounterpointError> {
    let kind = ConfirmationKind::try_from(kind)?;
    Sha256Digest::try_from(digest)?;
    Ok(ConfirmationPage {
        sentence: kind.sentence(counts_json)?,
        return_path: kind.return_path(),
    })
}

/// The counts of [`ConfirmationKind::LessonsReview`].
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LessonsReviewCounts {
    publish: u32,
    for_everyone: u32,
    turn_down: u32,
}

impl LessonsReviewCounts {
    fn read(json: &str) -> Result<Self, CounterpointError> {
        let refuse = CounterpointError::InvalidConfirmation;
        if json.len() > MAX_COUNTS_BYTES {
            return Err(refuse("the counts are too long"));
        }
        // serde would also read an array as the fields in order.
        if !json.trim_start().starts_with('{') {
            return Err(refuse("the counts are not an object"));
        }
        let c: Self =
            serde_json::from_str(json).map_err(|_| refuse("the counts are not this kind's"))?;
        if c.publish > MAX_CONFIRMATION_COUNT || c.turn_down > MAX_CONFIRMATION_COUNT {
            return Err(refuse("a count is too large"));
        }
        if c.for_everyone > c.publish {
            return Err(refuse("more for everyone than published"));
        }
        if c.publish == 0 && c.turn_down == 0 {
            return Err(refuse("nothing would happen"));
        }
        Ok(c)
    }

    fn sentence(&self) -> String {
        let lessons = |n: u32| match n {
            1 => "1 Lesson".to_owned(),
            n => format!("{n} Lessons"),
        };
        let reach = match (self.publish, self.for_everyone) {
            (1, 0) => "not for everyone".to_owned(),
            (1, _) => "for everyone".to_owned(),
            (_, 0) => "none of them for everyone".to_owned(),
            (p, e) if p == e => "all of them for everyone".to_owned(),
            (_, e) => format!("{e} of them for everyone"),
        };
        match (self.publish, self.turn_down) {
            (0, t) => format!("Turn down {}.", lessons(t)),
            (p, 0) => format!("Publish {}, {reach}.", lessons(p)),
            (p, t) => format!("Publish {}, {reach}. Turn down {t}.", lessons(p)),
        }
    }
}

/// A Confirmation's times as its row holds them, each set once.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ConfirmationTimes {
    /// When it was opened.
    pub opened_at: UnixSeconds,
    /// When a code confirmed it.
    pub confirmed_at: Option<UnixSeconds>,
    /// When it was used.
    pub used_at: Option<UnixSeconds>,
}

/// Where a Confirmation stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConfirmationState {
    /// Waiting for an Owner code.
    Open,
    /// Confirmed by a code and not used yet.
    Confirmed,
    /// Used: it did its one thing.
    Used,
    /// Over: ten minutes since opening (or opened after now), its session has ended, or its times
    /// disagree with each other.
    Ended,
}

/// Where a Confirmation stands at `now`; `session_alive` is
/// [`owner_session_alive`]'s answer for the session it was opened in.
pub fn confirmation_state(
    times: &ConfirmationTimes,
    session_alive: bool,
    now: UnixSeconds,
) -> ConfirmationState {
    use ConfirmationState as S;
    if !session_alive || !within(times.opened_at, PENDING_LIFETIME_SECS, now) {
        return S::Ended;
    }
    match (times.confirmed_at, times.used_at) {
        (None, None) => S::Open,
        (Some(c), None) if follows(times.opened_at, c) => S::Confirmed,
        (Some(c), Some(u)) if follows(times.opened_at, c) && follows(c, u) => S::Used,
        _ => S::Ended,
    }
}

/// What is asked of a Confirmation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConfirmationEvent {
    /// The confirm form was sent.
    Confirm,
    /// It is used as this kind; `None` for a kind the list doesn't hold.
    Use(Option<ConfirmationKind>),
}

/// What the shell does about it. JSON: its name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub enum ConfirmationStep {
    /// Go on: check the code, or use it.
    Go,
    /// It is already confirmed and not used: answer as then, check no code.
    Already,
    /// Refused, and nothing changes.
    Refused,
}

/// What a Confirmation of `kind`, standing at `state`, does with `event`.
/// Asked as another kind it is refused and not used up.
pub fn confirmation_step(
    kind: ConfirmationKind,
    state: ConfirmationState,
    event: ConfirmationEvent,
) -> ConfirmationStep {
    use ConfirmationEvent as E;
    use ConfirmationState as S;
    match (state, event) {
        (S::Open, E::Confirm) => ConfirmationStep::Go,
        (S::Confirmed, E::Confirm) => ConfirmationStep::Already,
        (S::Confirmed, E::Use(Some(asked))) if asked == kind => ConfirmationStep::Go,
        _ => ConfirmationStep::Refused,
    }
}
