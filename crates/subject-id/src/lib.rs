//! The one SubjectId derivation (D-11, D-197, D-207), for the bootstrap.
//! Not built yet (INFRA-0006's acceptance tests come first).

use std::fmt;

use counterpoint::{CounterpointError, NormalisedEmail, SubjectId, subject_from_digest};

/// Why a derivation was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The pepper is not exactly 32 bytes in canonical unpadded base64url.
    Pepper,
    /// Counterpoint refused the address.
    Email(CounterpointError),
}

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("not built yet")
    }
}

/// An environment's Subject pepper.
pub struct SubjectPepper(());

impl SubjectPepper {
    /// Not built yet: refuses everything.
    pub fn parse(_text: &str) -> Result<Self, Refusal> {
        Err(Refusal::Pepper)
    }
}

impl fmt::Debug for SubjectPepper {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SubjectPepper")
    }
}

/// Not built yet.
pub fn derive_subject_id(_pepper: &SubjectPepper, _email: &NormalisedEmail) -> SubjectId {
    subject_from_digest([0; 32])
}

/// Not built yet.
pub fn derive_owner(
    _pepper: &SubjectPepper,
    _raw: &str,
) -> Result<(NormalisedEmail, SubjectId), Refusal> {
    Err(Refusal::Pepper)
}
