//! What a sender sees of their own Responses (D-113, D-114, D-377): each
//! one received or seen, listed only while it arrived inside the listing
//! window, so whether it is listed never depends on its Disposition.

use schemars::JsonSchema;
use serde::Serialize;

use crate::config::{FugueConfig, PublicFrame};
use crate::ids::{Day, PostSlug, UnixSeconds};
use crate::public::PublicAnswer;

/// The most Responses one `fugue.my_responses` answer lists.
pub const MAX_LISTED_RESPONSES: usize = 100;

/// The listing window in days: the shortest unhandled retention period,
/// `min(held_days, collected_days)` (D-377).
fn window_days(config: &FugueConfig) -> u32 {
    let r = config.retention();
    r.held_days.min(r.collected_days)
}

/// Whether a Response that arrived on `arrived` is past the listing window
/// on `today` ("past" is strictly after, as in `retention`). The one
/// boundary for the list here and for FUG-0009's Dropped purge.
pub fn listing_window_passed(arrived: Day, today: Day, config: &FugueConfig) -> bool {
    today.0.saturating_sub(arrived.0) > window_days(config)
}

/// The first second a Response may have arrived at and still be listed at
/// `now`: the start of the earliest day inside the listing window.
pub fn listing_since(now: UnixSeconds, config: &FugueConfig) -> UnixSeconds {
    let first = now.day().0.saturating_sub(window_days(config));
    UnixSeconds::new(u64::from(first) * 86_400).unwrap_or(now)
}

/// What the shell knows of one of the sender's stored Responses. There is
/// no Disposition here, so no answer can carry one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MyResponseRow {
    /// The Response's reference.
    pub reference: String,
    /// The Post it answers.
    pub post: PostSlug,
    /// When it arrived.
    pub arrived: UnixSeconds,
    /// Whether the Owner has handled it.
    pub handled: bool,
}

/// Received or seen: all a sender learns of how a Response is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MyResponseState {
    /// Stored, whatever moderation decided.
    Received,
    /// The Owner has handled it.
    Seen,
}

/// One listed Response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MyResponse {
    /// The reference `fugue.withdraw` takes.
    pub reference: String,
    /// The Post it answers.
    pub post: PostSlug,
    /// When it was sent, Unix seconds.
    pub sent: UnixSeconds,
    /// Received or seen.
    pub state: MyResponseState,
}

/// The sender's Responses: exactly `{"responses": [...]}`, empty when there
/// is nothing to list. It is the `body` of a public answer (D-119).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MyResponses {
    /// Newest first, at most [`MAX_LISTED_RESPONSES`].
    pub responses: Vec<MyResponse>,
}

/// The listed view of `rows` at `now`: only those inside the listing
/// window, newest first (then by reference), at most
/// [`MAX_LISTED_RESPONSES`], in the public frame (D-119).
pub fn my_responses(
    rows: &[MyResponseRow],
    now: UnixSeconds,
    config: &FugueConfig,
) -> PublicAnswer<MyResponses> {
    let today = now.day();
    let mut listed: Vec<MyResponse> = rows
        .iter()
        .filter(|r| !listing_window_passed(r.arrived.day(), today, config))
        .map(|r| MyResponse {
            reference: r.reference.clone(),
            post: r.post.clone(),
            sent: r.arrived,
            state: if r.handled {
                MyResponseState::Seen
            } else {
                MyResponseState::Received
            },
        })
        .collect();
    listed.sort_by(|a, b| {
        b.sent
            .cmp(&a.sent)
            .then_with(|| a.reference.cmp(&b.reference))
    });
    listed.truncate(MAX_LISTED_RESPONSES);
    PublicAnswer::new(MyResponses { responses: listed }, config.frame())
}

/// What `fugue.withdraw` answers, whatever the reference named.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Withdrawn {
    /// The fixed wording.
    message: String,
}

/// The withdrawal wording: the same whether the reference named one of the
/// sender's Responses, someone else's or none, and whether it was featured.
pub const WITHDRAWN_MESSAGE: &str = "Done. If that reference named a Response you sent, it is withdrawn and no longer shown or kept.";

/// The withdrawal's public answer. It takes nothing but the frame, so no
/// answer says whether anything existed (D-113).
pub fn withdrawn(frame: &PublicFrame) -> PublicAnswer<Withdrawn> {
    PublicAnswer::new(
        Withdrawn {
            message: WITHDRAWN_MESSAGE.to_owned(),
        },
        frame,
    )
}
