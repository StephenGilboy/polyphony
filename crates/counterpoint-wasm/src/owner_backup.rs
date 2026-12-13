//! The backup code rules (FER-0008, D-36): which kind of Owner code a typed
//! string is (a backup code comes back in its normal form, for the shell to
//! hash), how a code is shown, and what a backup code does under the shared
//! lockout. A count travels as a whole, non-negative number; anything else
//! is refused, never rounded.

use counterpoint::{
    BackupDecision, BackupFound, CounterpointError, OwnerCodeKind, normalise_backup_code,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{answer, unix_seconds};

/// A failed-code count; any count past 255 is still past the limit.
fn count(n: f64) -> Result<u8, CounterpointError> {
    unix_seconds(n).map(|c| u8::try_from(u64::from(c)).unwrap_or(u8::MAX))
}

/// What the shell found, by name: `Unspent` or `Spent`; any other name is
/// `Unknown`, a failure, so a mistake in the shell never releases.
fn found(name: &str) -> BackupFound {
    match name {
        "Unspent" => BackupFound::Unspent,
        "Spent" => BackupFound::Spent,
        _ => BackupFound::Unknown,
    }
}

/// Which kind of Owner code `typed` is; a backup code in its normal form.
#[wasm_bindgen]
pub fn owner_code_kind(typed: &str) -> String {
    answer::<OwnerCodeKind>(Ok(counterpoint::owner_code_kind(typed)))
}

/// A code as shown once: four groups of four; null unless it normalises.
#[wasm_bindgen]
pub fn display_backup_code(code: &str) -> String {
    answer::<Option<String>>(Ok(
        normalise_backup_code(code).map(|c| counterpoint::display_backup_code(&c))
    ))
}

/// What a backup code does, from what the shell found and the failed codes
/// counted before this one.
#[wasm_bindgen]
pub fn accept_backup(found_name: &str, failed_before: f64) -> String {
    answer::<BackupDecision>(
        count(failed_before).map(|n| counterpoint::accept_backup(found(found_name), n)),
    )
}
