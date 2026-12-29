//! The one reviewed table of every Motif's Scopes (CTR-0005): Public,
//! Private or a page call's, read or write. A row is added or changed only with the pinned
//! table test in `tests/policy_security.rs`. Nothing here names a person, an
//! address or a SubjectId (D-104).

use super::{Effect, PageKind, Reach};

/// Every Scope the policy knows, with its Reach and Effect. A Scope not
/// listed here has no Reach and is never grantable.
///
/// - `antiphon:send` (D-91), `antiphon:read_private`, `antiphon:write` (D-96)
/// - `arpeggio:read` (D-71), `arpeggio:read_private`, `arpeggio:write` (D-72)
/// - `cadence:read` (D-61, CAD-0008: which Motifs are up),
///   `cadence:read_private` (D-160, D-433: the Owner's detail on every Motif;
///   it never gains a write)
/// - `echo:read` (MOT-0001; Echo is never bound in production, so there it
///   reaches nothing)
/// - `fugue:read`, `fugue:respond` (D-113), `fugue:read_private`,
///   `fugue:write` (D-115), `fugue:preview` (D-463: the draft behind a Draft
///   link, for the page that shows it)
/// - `repertoire:read` (D-345, REP-0003: any caller reads published
///   Lessons; the chat too), `repertoire:join` (D-352: a Visitor redeems an
///   Invite; a write, so never in the chat model set), `repertoire:shelf`,
///   `repertoire:propose` (D-345: the Owner's agents), `repertoire:curate`
///   (D-345: the Owner alone publishes), `repertoire:review` (D-429: what
///   the Owner's review page reads and keeps, and finishing a list that a
///   code already confirmed), `repertoire:confirmed` (D-429: carrying out
///   the list a used Confirmation names)
/// - `tonic:read` (D-49, TON-0005)
/// - `tonic:write` (D-351, TON-0007: the Owner edits the Profile through Tonic)
pub const SCOPE_POLICY: &[(&str, Reach, Effect)] = &[
    ("antiphon:send", Reach::Public, Effect::Write),
    ("antiphon:read_private", Reach::Private, Effect::Read),
    ("antiphon:write", Reach::Private, Effect::Write),
    ("arpeggio:read", Reach::Public, Effect::Read),
    ("arpeggio:read_private", Reach::Private, Effect::Read),
    ("arpeggio:write", Reach::Private, Effect::Write),
    ("cadence:read", Reach::Public, Effect::Read),
    ("cadence:read_private", Reach::Private, Effect::Read),
    ("echo:read", Reach::Public, Effect::Read),
    ("fugue:read", Reach::Public, Effect::Read),
    ("fugue:respond", Reach::Public, Effect::Write),
    ("fugue:read_private", Reach::Private, Effect::Read),
    ("fugue:write", Reach::Private, Effect::Write),
    ("fugue:preview", Reach::Page(PageKind::Open), Effect::Read),
    ("repertoire:read", Reach::Public, Effect::Read),
    ("repertoire:join", Reach::Public, Effect::Write),
    ("repertoire:shelf", Reach::Private, Effect::Write),
    ("repertoire:propose", Reach::Private, Effect::Write),
    ("repertoire:curate", Reach::Private, Effect::Write),
    (
        "repertoire:review",
        Reach::Page(PageKind::Owner),
        Effect::Write,
    ),
    (
        "repertoire:confirmed",
        Reach::Page(PageKind::Owner),
        Effect::Write,
    ),
    ("tonic:read", Reach::Public, Effect::Read),
    ("tonic:write", Reach::Private, Effect::Write),
];

/// The Scopes the Owner's agents hold (D-345, D-461), the one set an
/// app can get in place of what it asked for (D-464). They read the
/// Owner's public profile, blog and Lessons, read and write the blog's
/// drafts, keep Sketches and propose Lessons. One can publish: `fugue:write`,
/// whose Motif asks first ([`ASKS_FIRST`]). No other Scope that can publish
/// belongs here.
///
/// Changing this list is a decision. An Agent Grant is known by holding
/// exactly this set, so on the day a release changes it every older one stops
/// being one: its name leaves the Grants page and a refresh narrows its
/// tokens again, but the Grant keeps every Scope it was given, one taken off
/// this list included, until it is revoked or ends. So the release that
/// changes it carries an Owner step:
///
/// 1. When the deploy is done, wait ten minutes, so no older hold is left.
/// 2. Revoke the agents' older connections, known by the app's name (today
///    claude.ai's), and connect the agents again. The Owner's own connections
///    stay: they can hold the same Scopes, so never go by those.
/// 3. If a Scope is removed because it is unsafe, revoke before the deploy
///    as well.
///
/// Every Motif named here must be live for an Agent Grant to work (D-379):
/// holding back or rolling back one ends the agents' connection.
pub(super) const OWNER_AGENT_SCOPES: &[&str] = &[
    "fugue:read",
    "fugue:read_private",
    "fugue:write",
    "repertoire:propose",
    "repertoire:read",
    "repertoire:shelf",
    "tonic:read",
];

/// The write Scopes that can publish in the Owner's name, or change words
/// that are public already (`antiphon:write`, D-446). The two of the Owner's
/// review page count too, though no Grant can hold them: `repertoire:review`
/// can finish publishing a list that a code confirmed. A new write Scope is
/// placed here, or among those that can't, in `tests/owner_agents.rs`.
pub(super) const PUBLISHING_SCOPES: &[&str] = &[
    "antiphon:write",
    "arpeggio:write",
    "fugue:write",
    "repertoire:confirmed",
    "repertoire:curate",
    "repertoire:review",
    "tonic:write",
];

/// The publishing Scopes whose Motif asks the Owner, in the connected app,
/// before the public sees a change (D-462): the only ones the agents' set may
/// hold (D-464). Each further one is a decision. A Scope goes in only once its
/// Motif's question is on production, and comes out, with the agents' set,
/// before a release that takes the question away (`development/runbooks/deploy.md`,
/// "Rolling Fugue back past FUG-0018").
///
/// The Motif asks the app, and the app answers, so this never says that the
/// Owner is sure to be asked.
pub(super) const ASKS_FIRST: &[&str] = &["fugue:write"];
