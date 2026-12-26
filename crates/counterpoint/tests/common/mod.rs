//! What the `release_*` tests share: the sample file and how a refusal reads.

mod garden;

use counterpoint::{CounterpointError, Release, ReleaseRefusal};

pub(crate) use garden::{adding, garden, with, without};

/// Why `text` is refused.
pub(crate) fn refused(text: &str) -> CounterpointError {
    Release::read(text.as_bytes()).unwrap_err()
}

/// The refusal `why` at `at`.
pub(crate) fn at(at: &str, why: ReleaseRefusal) -> CounterpointError {
    CounterpointError::InvalidRelease {
        at: at.to_owned(),
        why,
    }
}
