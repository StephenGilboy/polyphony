//! A Panel's outcome (CTR-0009, D-384): what a kept Panel shows from its
//! read's result, its last good Copy, its Motif's state, Lockdown, the
//! Viewer's tier and where it is, under the Panel policy. Pure: every time
//! comes in as a value.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::plan::ViewerTier;
use super::policy::PanelPolicy;
use crate::claims::UnixSeconds;
use crate::health::MotifState;

/// What the page read got for a Panel, as Cadence's page read (CAD-0011)
/// maps a Tool result and its own refusals.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ReadResult {
    /// The Motif answered and `check_panel_answer` accepted it, keeping
    /// `items` items.
    Answered {
        /// How many items the accepted answer kept.
        items: u32,
    },
    /// An authoritative no: the Motif answered `not_found` or
    /// `invalid_arguments` (or an answer `check_panel_answer` refused as
    /// `NotFound`), or Cadence refused the read before any call.
    Refused,
    /// The Motif's own fixed refusal (`internal` with the message
    /// `refused`): only the Motif knows why, so no Copy is served (the Owner's
    /// pick A, 2026-12-19).
    Opaque,
    /// No answer: the deadline passed, `unavailable`, any other `internal`,
    /// Offline at Cadence, or an answer `check_panel_answer` refused.
    Failed,
    /// The shell used a fresh Copy and made no read.
    NotRead,
}

/// When a Panel's Copy was made, and now, both in Unix seconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CopyAge {
    /// When the Copy was made.
    pub made_at: UnixSeconds,
    /// This request's time.
    pub now: UnixSeconds,
}

/// Where a Panel is shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PanelOn {
    /// On a composed page (the home page, a Fugue Page), among others.
    Composed,
    /// On its kind's own page (a Post's page), as the page's main Panel.
    Own,
}

/// What a kept Panel shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum PanelOutcome {
    /// The answer it has: the read's, or else a fresh Copy.
    Fresh,
    /// Its Copy, labelled with its age.
    Stale {
        /// How old the Copy is, in seconds.
        age_seconds: u64,
    },
    /// The note that its Motif isn't answering. On its kind's own page, for
    /// an `Opaque` read, the caller answers 503 with Retry-After.
    Note,
    /// Its kind's empty text (an answer with no items, on its own page).
    Empty,
    /// Nothing, and the shell deletes its Copy: the Motif said no. On its
    /// kind's own page the caller answers 404.
    Withdrawn,
    /// Nothing (Lockdown, or no items on a composed page).
    Dropped,
}

/// A Panel's outcome, decided in this order:
///
/// 1. Lockdown: `Dropped`; no Motif data and no Copy.
/// 2. A `Disabled` Motif: `Note`, whatever the read or Copy.
/// 3. `Opaque`: `Note`, never a Copy.
/// 4. `Refused`: `Withdrawn`, never a Copy.
/// 5. `Answered` with no items: `Empty` on its own page, `Dropped` on a
///    composed page; with items: `Fresh`.
/// 6. `Failed` or `NotRead`: a Copy is usable only for the public tier,
///    made no later than now and at most `copy_stale_secs` old; at most
///    `copy_fresh_secs` old it is `Fresh`, else `Stale` with its age. No
///    usable Copy: `Note`.
///
/// Lockdown and `state` must be this request's, from the page read, never
/// from when the Copy was made: a `NotRead` Panel still gets them from the
/// page read, which reads no Motif for it. Ages saturate, so no time
/// panics or wraps.
///
/// ```
/// use counterpoint::{CopyAge, MotifState, PanelOn, PanelOutcome, PanelPolicy, PanelPolicyFields, ReadResult, UnixSeconds, ViewerTier, panel_outcome};
///
/// let policy = PanelPolicy::new(PanelPolicyFields { copy_fresh_secs: 60, copy_stale_secs: 3_600 }).unwrap();
/// let copy = CopyAge { made_at: UnixSeconds::try_from(1_000).unwrap(), now: UnixSeconds::try_from(1_100).unwrap() };
/// let out = panel_outcome(ReadResult::Failed, Some(copy), MotifState::Online, false, ViewerTier::Public, PanelOn::Composed, &policy);
/// assert_eq!(out, PanelOutcome::Stale { age_seconds: 100 });
/// ```
pub fn panel_outcome(
    read: ReadResult,
    copy: Option<CopyAge>,
    state: MotifState,
    lockdown: bool,
    tier: ViewerTier,
    on: PanelOn,
    policy: &PanelPolicy,
) -> PanelOutcome {
    if lockdown {
        return PanelOutcome::Dropped;
    }
    if state == MotifState::Disabled {
        return PanelOutcome::Note;
    }
    match read {
        ReadResult::Opaque => PanelOutcome::Note,
        ReadResult::Refused => PanelOutcome::Withdrawn,
        ReadResult::Answered { items: 0 } => match on {
            PanelOn::Own => PanelOutcome::Empty,
            PanelOn::Composed => PanelOutcome::Dropped,
        },
        ReadResult::Answered { .. } => PanelOutcome::Fresh,
        ReadResult::Failed | ReadResult::NotRead => from_copy(copy, tier, policy),
    }
}

fn from_copy(copy: Option<CopyAge>, tier: ViewerTier, policy: &PanelPolicy) -> PanelOutcome {
    let Some(c) = copy else {
        return PanelOutcome::Note;
    };
    if tier != ViewerTier::Public || c.made_at > c.now {
        return PanelOutcome::Note;
    }
    let age = c.now.get().saturating_sub(c.made_at.get());
    if age <= policy.copy_fresh_secs() {
        PanelOutcome::Fresh
    } else if age <= policy.copy_stale_secs() {
        PanelOutcome::Stale { age_seconds: age }
    } else {
        PanelOutcome::Note
    }
}

/// [`panel_outcome`]'s inputs other than the policy, as one value: the
/// shape the WASM export reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PanelOutcomeInput {
    /// What the page read got.
    pub read: ReadResult,
    /// The Copy's age, if there is a Copy.
    pub copy: Option<CopyAge>,
    /// The Motif's state, from this request's page read.
    pub state: MotifState,
    /// Whether Lockdown is on, from this request's page read.
    pub lockdown: bool,
    /// The Viewer's tier.
    pub tier: ViewerTier,
    /// Where the Panel is shown.
    pub on: PanelOn,
}

impl PanelOutcomeInput {
    /// The outcome under `policy`.
    pub fn outcome(&self, policy: &PanelPolicy) -> PanelOutcome {
        panel_outcome(
            self.read,
            self.copy,
            self.state,
            self.lockdown,
            self.tier,
            self.on,
            policy,
        )
    }
}
