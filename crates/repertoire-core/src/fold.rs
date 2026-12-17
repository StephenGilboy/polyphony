//! The fold: one comparison form for texts that should count as the same.
//!
//! [`fold`] lowers case, collapses whitespace, turns full-width ASCII into
//! ASCII, drops combining marks, turns precomposed Latin letters into their
//! base letter and maps a fixed table of Cyrillic and Greek look-alikes to
//! Latin letters. So `Résumé`, `RE\u{301}SUME\u{301}`, `ｒｅｓｕｍｅ` and
//! `rеsumе` (Cyrillic `е`) all fold to `resume`.
//!
//! A copy of `fugue-core`'s fold (FU-176 covers the copies), unchanged
//! but for these docs. It is a small, table-driven stand-in for Unicode
//! normalisation (D-366). It covers Latin-script look-alikes only and is
//! **not** a UTS #39 confusable skeleton
//! (<https://www.unicode.org/reports/tr39/>): two texts can look the same
//! and still fold apart, through scripts the tables don't list. Here the
//! injection net's phrase rules and the shareable net's private terms run
//! over it.
//!
//! Folding twice changes nothing: every output character is a fixed point.

/// Precomposed Latin letters (both cases) and their base letter, as inclusive
/// ranges of code points: Latin-1 Supplement, Latin Extended-A, the two
/// horned letters of Latin Extended-B and Latin Extended Additional.
const PRECOMPOSED: &[(u32, u32, char)] = &[
    (0x00E0, 0x00E5, 'a'),
    (0x00E7, 0x00E7, 'c'),
    (0x00E8, 0x00EB, 'e'),
    (0x00EC, 0x00EF, 'i'),
    (0x00F1, 0x00F1, 'n'),
    (0x00F2, 0x00F6, 'o'),
    (0x00F8, 0x00F8, 'o'),
    (0x00F9, 0x00FC, 'u'),
    (0x00FD, 0x00FD, 'y'),
    (0x00FF, 0x00FF, 'y'),
    (0x0100, 0x0105, 'a'),
    (0x0106, 0x010D, 'c'),
    (0x010E, 0x0111, 'd'),
    (0x0112, 0x011B, 'e'),
    (0x011C, 0x0123, 'g'),
    (0x0124, 0x0127, 'h'),
    (0x0128, 0x0131, 'i'),
    (0x0134, 0x0135, 'j'),
    (0x0136, 0x0137, 'k'),
    (0x0139, 0x0142, 'l'),
    (0x0143, 0x0148, 'n'),
    (0x014C, 0x0151, 'o'),
    (0x0154, 0x0159, 'r'),
    (0x015A, 0x0161, 's'),
    (0x0162, 0x0167, 't'),
    (0x0168, 0x0173, 'u'),
    (0x0174, 0x0175, 'w'),
    (0x0176, 0x0178, 'y'),
    (0x0179, 0x017E, 'z'),
    (0x017F, 0x017F, 's'),
    (0x01A0, 0x01A1, 'o'),
    (0x01AF, 0x01B0, 'u'),
    (0x1E00, 0x1E01, 'a'),
    (0x1E02, 0x1E07, 'b'),
    (0x1E08, 0x1E09, 'c'),
    (0x1E0A, 0x1E13, 'd'),
    (0x1E14, 0x1E1D, 'e'),
    (0x1E1E, 0x1E1F, 'f'),
    (0x1E20, 0x1E21, 'g'),
    (0x1E22, 0x1E2B, 'h'),
    (0x1E2C, 0x1E2F, 'i'),
    (0x1E30, 0x1E35, 'k'),
    (0x1E36, 0x1E3D, 'l'),
    (0x1E3E, 0x1E43, 'm'),
    (0x1E44, 0x1E4B, 'n'),
    (0x1E4C, 0x1E53, 'o'),
    (0x1E54, 0x1E57, 'p'),
    (0x1E58, 0x1E5F, 'r'),
    (0x1E60, 0x1E69, 's'),
    (0x1E6A, 0x1E71, 't'),
    (0x1E72, 0x1E7B, 'u'),
    (0x1E7C, 0x1E7F, 'v'),
    (0x1E80, 0x1E89, 'w'),
    (0x1E8A, 0x1E8D, 'x'),
    (0x1E8E, 0x1E8F, 'y'),
    (0x1E90, 0x1E95, 'z'),
    (0x1E96, 0x1E96, 'h'),
    (0x1E97, 0x1E97, 't'),
    (0x1E98, 0x1E98, 'w'),
    (0x1E99, 0x1E99, 'y'),
    (0x1EA0, 0x1EB7, 'a'),
    (0x1EB8, 0x1EC7, 'e'),
    (0x1EC8, 0x1ECB, 'i'),
    (0x1ECC, 0x1EE3, 'o'),
    (0x1EE4, 0x1EF1, 'u'),
    (0x1EF2, 0x1EF9, 'y'),
];

/// Cyrillic and Greek letters, upper and lower case, that look like a Latin
/// letter, and that letter. Upper-case forms map by their shape (Greek `Η`
/// is `h`), so they are looked up before lower-casing.
const LOOK_ALIKES: &[(char, char)] = &[
    // Cyrillic, upper case
    ('\u{0405}', 's'),
    ('\u{0406}', 'i'),
    ('\u{0408}', 'j'),
    ('\u{0410}', 'a'),
    ('\u{0412}', 'b'),
    ('\u{0415}', 'e'),
    ('\u{041A}', 'k'),
    ('\u{041C}', 'm'),
    ('\u{041D}', 'h'),
    ('\u{041E}', 'o'),
    ('\u{0420}', 'p'),
    ('\u{0421}', 'c'),
    ('\u{0422}', 't'),
    ('\u{0423}', 'y'),
    ('\u{0425}', 'x'),
    // Cyrillic, lower case
    ('\u{0430}', 'a'),
    ('\u{0435}', 'e'),
    ('\u{043E}', 'o'),
    ('\u{0440}', 'p'),
    ('\u{0441}', 'c'),
    ('\u{0443}', 'y'),
    ('\u{0445}', 'x'),
    ('\u{0451}', 'e'),
    ('\u{0455}', 's'),
    ('\u{0456}', 'i'),
    ('\u{0457}', 'i'),
    ('\u{0458}', 'j'),
    ('\u{04CF}', 'l'),
    ('\u{0501}', 'd'),
    // Greek, upper case
    ('\u{0391}', 'a'),
    ('\u{0392}', 'b'),
    ('\u{0395}', 'e'),
    ('\u{0396}', 'z'),
    ('\u{0397}', 'h'),
    ('\u{0399}', 'i'),
    ('\u{039A}', 'k'),
    ('\u{039C}', 'm'),
    ('\u{039D}', 'n'),
    ('\u{039F}', 'o'),
    ('\u{03A1}', 'p'),
    ('\u{03A4}', 't'),
    ('\u{03A5}', 'y'),
    ('\u{03A7}', 'x'),
    // Greek, lower case
    ('\u{03B1}', 'a'),
    ('\u{03B9}', 'i'),
    ('\u{03BA}', 'k'),
    ('\u{03BD}', 'v'),
    ('\u{03BF}', 'o'),
    ('\u{03C1}', 'p'),
    ('\u{03C4}', 't'),
    ('\u{03C5}', 'u'),
    ('\u{03C7}', 'x'),
];

/// Combining marks dropped by the fold, as inclusive ranges.
const COMBINING: &[(u32, u32)] = &[
    (0x0300, 0x036F),
    (0x1AB0, 0x1AFF),
    (0x1DC0, 0x1DFF),
    (0x20D0, 0x20FF),
    (0xFE20, 0xFE2F),
];

fn look_alike(c: char) -> Option<char> {
    LOOK_ALIKES
        .iter()
        .find(|(from, _)| *from == c)
        .map(|(_, to)| *to)
}

fn base_letter(c: char) -> Option<char> {
    let n = u32::from(c);
    PRECOMPOSED
        .iter()
        .find(|(first, last, _)| (*first..=*last).contains(&n))
        .map(|(_, _, base)| *base)
}

fn is_combining(c: char) -> bool {
    let n = u32::from(c);
    COMBINING
        .iter()
        .any(|(first, last)| (*first..=*last).contains(&n))
}

/// Full-width ASCII (U+FF01 to U+FF5E) as ASCII, and the ideographic space
/// as a space.
fn narrow(c: char) -> char {
    let n = u32::from(c);
    if (0xFF01..=0xFF5E).contains(&n) {
        char::from_u32(n - 0xFEE0).unwrap_or(c)
    } else if n == 0x3000 {
        ' '
    } else {
        c
    }
}

/// One character, after `narrow`, pushed in folded form.
fn push_folded(out: &mut String, c: char) {
    if let Some(latin) = look_alike(c) {
        out.push(latin);
        return;
    }
    for lower in c.to_lowercase() {
        if let Some(latin) = look_alike(lower) {
            out.push(latin);
        } else if let Some(base) = base_letter(lower) {
            out.push(base);
        } else if !is_combining(lower) {
            out.push(lower);
        }
    }
}

/// The folded form of `s`; see the module docs. Whitespace runs become one
/// space, and leading and trailing whitespace goes.
pub fn fold(s: &str) -> String {
    let mut folded = String::with_capacity(s.len());
    for c in s.chars() {
        push_folded(&mut folded, narrow(c));
    }
    let mut out = String::with_capacity(folded.len());
    for word in folded.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{COMBINING, LOOK_ALIKES, PRECOMPOSED, fold};

    #[test]
    fn the_tables_map_to_lower_case_ascii_and_ranges_are_sorted() {
        for (_, to) in LOOK_ALIKES {
            assert!(to.is_ascii_lowercase());
        }
        for pair in PRECOMPOSED.windows(2) {
            assert!(pair[0].1 < pair[1].0);
        }
        for (first, last, base) in PRECOMPOSED {
            assert!(first <= last && base.is_ascii_lowercase());
        }
        for pair in COMBINING.windows(2) {
            assert!(pair[0].1 < pair[1].0);
        }
    }

    #[test]
    fn every_table_entry_is_a_fixed_point_after_one_fold() {
        for (from, _) in LOOK_ALIKES {
            let once = fold(&from.to_string());
            assert_eq!(fold(&once), once);
        }
        for (first, last, _) in PRECOMPOSED {
            for n in *first..=*last {
                let c = char::from_u32(n).unwrap();
                let once = fold(&c.to_string());
                assert_eq!(fold(&once), once, "{c}");
            }
        }
    }
}
