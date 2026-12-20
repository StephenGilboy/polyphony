//! Motif health (CTR-0007, D-60, D-61, D-160): every rule about whether a
//! Motif is up and what that means for a Tool call or a Tool list, as pure
//! functions, so Cadence's registry, call path and `cadence.motifs` only
//! read, call and write (D-24).
//!
//! - [`HealthPolicy`]: every threshold and time, from Cadence's config; no
//!   default and no constant in the crate (D-06, D-104).
//! - [`judge_probe`] turns a probe's raw answer into a [`ProbeOutcome`];
//!   [`fold`] folds one [`HealthEvent`] into a Motif's [`MotifHealth`],
//!   one state step at most; [`Registry`] is the snapshot Cadence stores.
//! - [`routable`] and [`visible_tools_available`]: availability can only
//!   take Tools away from what a Scope set already reaches.
//! - [`breaker_step`] and [`breaker_allows`]: an isolate's own circuit
//!   breaker, counting only transport failures and timeouts.
//! - [`motif_status_for`]: the status answer, never an oracle for Motifs
//!   the caller can't see.
//! - [`snapshot_use`]: when an isolate's copy of the registry is fresh,
//!   usable, or due to be read again (CAD-0007).
//!
//! The ordered call check is `BoundMotifs::check_call` in `calls.rs`.

mod breaker;
mod fold;
mod policy;
mod probe;
mod registry;
mod snapshot;
mod types;
mod view;

pub use breaker::{
    CallFailure, IsolateBreaker, IsolateBreakers, OpenBreaker, breaker_allows, breaker_step,
};
pub use fold::fold;
pub use policy::{HealthPolicy, HealthPolicyFields, MAX_PROBE_TIMEOUT_MS};
pub use probe::judge_probe;
pub use registry::{HistoryEntry, MAX_HISTORY, MAX_REGISTRY_VERSION, Registry};
pub use snapshot::{SnapshotFreshness, SnapshotUse, snapshot_use};
pub use types::{
    HealthEvent, ManifestDigest, MotifHealth, MotifState, OwnerAction, OwnerVia, ProbeAnswer,
    ProbeOutcome, Reason, Transition,
};
pub use view::{MotifStatus, StatusDetail, motif_status_for, routable, visible_tools_available};
