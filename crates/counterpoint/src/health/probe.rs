//! Judging a probe's raw answer (D-24: the shell never decides that a
//! manifest is a failed probe).

use super::policy::HealthPolicy;
use super::types::{ManifestDigest, ProbeAnswer, ProbeOutcome, Reason};
use crate::calls::is_reserved;
use crate::error::CounterpointError;
use crate::ids::MotifId;
use crate::manifest::ToolManifest;

/// What a probe of the Motif bound as `binding` showed:
///
/// - no answer: `Failed(ProbeTimeout)` or `Failed(ProbeTransport)`, and an
///   answer that took `probe_timeout_ms` or longer is `Failed(ProbeTimeout)`;
/// - a `cadence` binding: `Refused(ReservedMotif)`;
/// - the text read through [`ToolManifest::from_json`] (size and depth
///   limits first): over the size limit is `Refused(ManifestTooLarge)`, any
///   other refusal `Refused(ManifestMalformed)`;
/// - then, as `BoundMotifs::accept_manifest` checks: a manifest named
///   `cadence` (`ReservedMotif`), named for another Motif
///   (`ManifestWrongMotif`), or of a Contract version that is
///   incompatible or below [`NAMED_CALL_SINCE`](crate::NAMED_CALL_SINCE)
///   (`IncompatibleContract`);
/// - otherwise `Accepted`, with the manifest's digest and the latency.
///
/// Only a reason code is kept from a refused answer, never its text.
pub fn judge_probe(binding: &MotifId, answer: &ProbeAnswer, p: &HealthPolicy) -> ProbeOutcome {
    let (text, latency_ms) = match answer {
        ProbeAnswer::TimedOut => return ProbeOutcome::Failed(Reason::ProbeTimeout),
        ProbeAnswer::TransportFailed => return ProbeOutcome::Failed(Reason::ProbeTransport),
        ProbeAnswer::Answered { text, latency_ms } => (text, *latency_ms),
    };
    if latency_ms >= p.probe_timeout_ms() {
        return ProbeOutcome::Failed(Reason::ProbeTimeout);
    }
    if is_reserved(binding) {
        return ProbeOutcome::Refused(Reason::ReservedMotif);
    }
    let manifest = match ToolManifest::from_json(text) {
        Ok(m) => m,
        Err(CounterpointError::ManifestTooLarge { .. }) => {
            return ProbeOutcome::Refused(Reason::ManifestTooLarge);
        }
        Err(_) => return ProbeOutcome::Refused(Reason::ManifestMalformed),
    };
    if is_reserved(manifest.motif()) {
        return ProbeOutcome::Refused(Reason::ReservedMotif);
    }
    if manifest.motif() != binding {
        return ProbeOutcome::Refused(Reason::ManifestWrongMotif);
    }
    if !manifest.contract().is_bindable() {
        return ProbeOutcome::Refused(Reason::IncompatibleContract);
    }
    ProbeOutcome::Accepted {
        digest: ManifestDigest::of(&manifest),
        latency_ms,
    }
}
