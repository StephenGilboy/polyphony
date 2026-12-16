//! The Owner's backup code rules (FER-0008, D-36): the shape of a backup
//! code and how one typed is normalised, which kind of Owner code a string
//! is, how a code is shown, and what a backup code does under the same
//! per-Owner hourly lockout as a TOTP code (D-34).
//!
//! Pure: the shell makes the random codes, keys their hashes with a pepper
//! and looks the hash up in the Owner's live set, then reports what it found
//! and how many failed Owner codes it counted. Every access decision is made
//! here, never in TypeScript (D-30).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::owner_totp::{MAX_FAILED_CODES, OwnerAttempt, attempt_allowed, code_well_formed};

/// Codes in a backup set (D-36).
pub const BACKUP_SET_SIZE: usize = 10;
/// Characters in a backup code: 16 base32 characters, 80 bits (D-36).
pub const BACKUP_CODE_CHARS: usize = 16;
/// Characters per group when a code is shown: `ABCD-EFGH-JKLM-NPQR`.
const GROUP: usize = 4;

/// A backup code in its one normal form: 16 characters from RFC 4648's
/// base32 alphabet (`A-Z`, `2-7`), upper case. JSON: that string.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct BackupCode(String);

impl BackupCode {
    /// The normal form, as hashed and stored.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl core::fmt::Debug for BackupCode {
    /// Never the code: it stands in for the Owner's second factor.
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str("BackupCode(..)")
    }
}

fn base32(b: u8) -> bool {
    b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b)
}

/// A typed backup code in its normal form: ASCII spaces and hyphens are
/// dropped and ASCII letters upper-cased, then exactly 16 base32 characters
/// must remain. Anything else (other whitespace, full-width letters, `0`,
/// `1`, `8`, `9`, a wrong length) is `None`.
pub fn normalise_backup_code(typed: &str) -> Option<BackupCode> {
    let kept: String = typed
        .bytes()
        .filter(|b| *b != b' ' && *b != b'-')
        .map(|b| char::from(b.to_ascii_uppercase()))
        .collect();
    let ok = typed.is_ascii() && kept.len() == BACKUP_CODE_CHARS && kept.bytes().all(base32);
    ok.then_some(BackupCode(kept))
}

/// A backup code as shown once to the Owner: four groups of four.
pub fn display_backup_code(code: &BackupCode) -> String {
    code.0
        .as_bytes()
        .chunks(GROUP)
        .map(|c| c.iter().map(|b| char::from(*b)).collect::<String>())
        .collect::<Vec<_>>()
        .join("-")
}

/// Which kind of Owner code a typed string is. The kinds can't overlap: a
/// TOTP code is six digits, a backup code sixteen base32 characters.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind", content = "code")]
pub enum OwnerCodeKind {
    /// Six ASCII digits: compare against the TOTP steps.
    Totp,
    /// A backup code in its normal form: hash it and look it up.
    Backup(BackupCode),
    /// Neither: a failed guess, never compared.
    Malformed,
}

/// The kind of Owner code `typed` is.
pub fn owner_code_kind(typed: &str) -> OwnerCodeKind {
    if code_well_formed(typed) {
        OwnerCodeKind::Totp
    } else {
        normalise_backup_code(typed).map_or(OwnerCodeKind::Malformed, OwnerCodeKind::Backup)
    }
}

/// What the shell found for a backup code's keyed hash in the Owner's live
/// set.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum BackupFound {
    /// In the live set and not yet spent.
    Unspent,
    /// In the live set and already spent: a replay, alerted at once.
    Spent,
    /// Not in the live set (or no pepper to hash it with).
    Unknown,
}

/// What a submitted backup code does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "kind")]
pub enum BackupDecision {
    /// An unspent code of the live set: spend it and release.
    Release,
    /// A failure that leaves the Owner under the limit. `spent_reuse` says
    /// the code was one already spent, which alerts the Owner at once.
    Refuse {
        /// The code was spent before.
        spent_reuse: bool,
    },
    /// The failure that reaches the limit (the same count as TOTP codes).
    Deny {
        /// The code was spent before.
        spent_reuse: bool,
    },
    /// The Owner was already locked out: nothing is evaluated or released.
    Locked,
}

/// What a backup code does: `found` is what the shell's lookup answered and
/// `failed_before` the failed Owner codes (of any kind) counted in the last
/// hour before this one.
pub fn accept_backup(found: BackupFound, failed_before: u8) -> BackupDecision {
    if attempt_allowed(failed_before) == OwnerAttempt::Locked {
        return BackupDecision::Locked;
    }
    let spent_reuse = found == BackupFound::Spent;
    match found {
        BackupFound::Unspent => BackupDecision::Release,
        _ if failed_before.saturating_add(1) >= MAX_FAILED_CODES => {
            BackupDecision::Deny { spent_reuse }
        }
        _ => BackupDecision::Refuse { spent_reuse },
    }
}
