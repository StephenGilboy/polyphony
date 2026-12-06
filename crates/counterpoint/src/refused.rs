//! The one table of characters refused in Tool descriptions and input
//! schemas: characters that render as nothing, reorder text, or hide text
//! from a person reviewing a Tool (OWASP MCP03, tool poisoning).
//!
//! Source: Unicode 18.0.0, read 2026-12-06:
//! - `Default_Ignorable_Code_Point` (DerivedCoreProperties.txt),
//! - `Bidi_Control` (PropList.txt; already inside the line above),
//! - General_Category `Cc` (extracted/DerivedGeneralCategory.txt): C0, DEL, C1,
//! - U+2028 LINE SEPARATOR and U+2029 PARAGRAPH SEPARATOR,
//! - U+FFF9-FFFB, the interlinear annotation anchor, separator and
//!   terminator: they mark text a renderer may lay out apart or drop, and the
//!   Unicode Standard (§23.8, Specials) intends them for use inside an
//!   application, not for interchange.
//!
//! The other format characters (General_Category `Cf`) outside this union,
//! U+0600-0605, U+06DD, U+070F, U+0890-0891, U+08E2, U+110BD, U+110CD and
//! U+13430-1343F, are visible prepended marks or layout controls and stay
//! accepted. A Unicode upgrade is a deliberate edit of this table, recorded
//! in the plan of the story that does it.

/// Refused code points as inclusive ranges: sorted, non-overlapping, adjacent
/// ranges merged. 19 ranges, 4,244 code points.
pub const REFUSED: &[(u32, u32)] = &[];

/// Whether `c` is in the refused table ([`REFUSED`]).
pub fn is_refused(c: char) -> bool {
    // Stub until the implementation commit.
    let _ = c;
    false
}

#[cfg(test)]
mod tests {
    use super::REFUSED;

    #[test]
    fn the_refused_table_is_sorted_non_overlapping_and_merged() {
        for (first, last) in REFUSED {
            assert!(first <= last, "{first:#X}..{last:#X}");
        }
        for pair in REFUSED.windows(2) {
            let (_, last) = pair[0];
            let (next, _) = pair[1];
            assert!(last + 1 < next, "{last:#X} and {next:#X} overlap or touch");
        }
    }

    #[test]
    fn the_refused_table_holds_19_ranges_and_4244_code_points() {
        let count: u32 = REFUSED.iter().map(|(first, last)| last - first + 1).sum();
        assert_eq!(REFUSED.len(), 19);
        assert_eq!(count, 4244);
    }
}
