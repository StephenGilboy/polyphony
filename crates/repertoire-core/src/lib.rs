//! Repertoire's pure core: the lessons library (GLOSSARY.md, Library).
//!
//! Every rule about what a Lesson, Proposal or Sketch may hold, who may see a
//! Lesson, how Lessons change over time and how they are framed for a reader
//! lives here, so the Worker can only store and return what these rules
//! accept (D-343 to D-352). Every function is pure: no IO, no clock, no
//! randomness (D-30).
//!
//! # Errors never echo
//!
//! A [`RepertoireError`] carries a JSON path and a [`Rule`], never any part
//! of the input: no sample of a value, and no key the caller wrote. A path is
//! built only from field names this crate knows and list positions, so a
//! refused credential or private term is never logged or returned.
//!
//! This first part holds the strict JSON reader and the error type; the
//! checked Library types arrive with REP-0001's later parts.
#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod error;
// The reader's first callers are the Proposal and config checks (REP-0001
// PR 2 and PR 3); until then only its tests use it.
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "first called by the config check in REP-0001 PR 2"
    )
)]
mod json;
pub mod limits;

pub use error::{RepertoireError, Rule};
