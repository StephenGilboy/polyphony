//! The one reviewed table of every Motif's Scopes (CTR-0005): Public or
//! Private, read or write. A row is added or changed only with the pinned
//! table test in `tests/policy_security.rs`. Nothing here names a person, an
//! address or a SubjectId (D-104).

use super::{Effect, Reach};

/// Every Scope the policy knows, with its Reach and Effect. A Scope not
/// listed here is neither Public nor Private and is never grantable.
///
/// - `antiphon:send` (D-91), `antiphon:read_private`, `antiphon:write` (D-96)
/// - `arpeggio:read` (D-71), `arpeggio:read_private`, `arpeggio:write` (D-72)
/// - `echo:read` (MOT-0001; Echo is never bound in production, so there it
///   reaches nothing)
/// - `fugue:read`, `fugue:respond` (D-113), `fugue:read_private`,
///   `fugue:write` (D-115)
/// - `tonic:read` (D-49, TON-0005)
/// - `tonic:write` (D-351, TON-0007: the Owner edits the Profile through Tonic)
///
/// `cadence:read` and `cadence:admin` arrive with CAD-0008 (FU-327).
pub const SCOPE_POLICY: &[(&str, Reach, Effect)] = &[
    ("antiphon:send", Reach::Public, Effect::Write),
    ("antiphon:read_private", Reach::Private, Effect::Read),
    ("antiphon:write", Reach::Private, Effect::Write),
    ("arpeggio:read", Reach::Public, Effect::Read),
    ("arpeggio:read_private", Reach::Private, Effect::Read),
    ("arpeggio:write", Reach::Private, Effect::Write),
    ("echo:read", Reach::Public, Effect::Read),
    ("fugue:read", Reach::Public, Effect::Read),
    ("fugue:respond", Reach::Public, Effect::Write),
    ("fugue:read_private", Reach::Private, Effect::Read),
    ("fugue:write", Reach::Private, Effect::Write),
    ("tonic:read", Reach::Public, Effect::Read),
    ("tonic:write", Reach::Private, Effect::Write),
];
