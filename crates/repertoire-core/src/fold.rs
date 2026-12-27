//! The fold: one comparison form for texts that should count as the same.
//!
//! [`fold`] lowers case, collapses whitespace, turns full-width ASCII into
//! ASCII, drops combining marks, turns precomposed Latin letters into their
//! base letter and maps a fixed table of Cyrillic and Greek look-alikes, with
//! or without an accent, to Latin letters. So `Résumé`, `RE\u{301}SUME\u{301}`,
//! `ｒｅｓｕｍｅ` and `rеsumе` (Cyrillic `е`) all fold to `resume`.
//!
//! Then comes a wider table made from Unicode's own data, [`look_alikes`]
//! (FU-1060): mathematical, circled and superscript letters and digits, small
//! capitals, ligatures, and letters of other scripts that look like a Latin
//! one, such as Cherokee. Letters shown as symbols (in parentheses, outlined,
//! or the pairs that make a flag) fold to a word of their own, and the rules
//! that look for words read them in other ways too ([`readings`]).
//!
//! It began as a copy of `fugue-core`'s fold (FU-176 covers the copies). It
//! is a small, table-driven stand-in for Unicode normalisation (D-366). It
//! covers Latin look-alikes only and is **not** a UTS #39 confusable skeleton
//! (<https://www.unicode.org/reports/tr39/>): two texts can look the same and
//! still fold apart, as `1` and `l` do, or `rn` and `m`. Here the injection
//! net's phrase rules, the shareable net's private terms and the comparison
//! with what agents handed in run over it.
//!
//! Folding twice changes nothing: every output character is a fixed point.

use crate::look_alikes::{self, RUNS, SEVERAL};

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
/// letter, and that letter. Both cases map by their shape (Greek `Η` is `h`,
/// `η` is `n`), so upper-case forms are looked up before lower-casing.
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
    ('\u{0432}', 'b'),
    ('\u{0435}', 'e'),
    ('\u{043A}', 'k'),
    ('\u{043C}', 'm'),
    ('\u{043D}', 'h'),
    ('\u{043E}', 'o'),
    ('\u{0440}', 'p'),
    ('\u{0441}', 'c'),
    ('\u{0442}', 't'),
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
    ('\u{03B2}', 'b'),
    ('\u{03B5}', 'e'),
    ('\u{03B6}', 'z'),
    ('\u{03B7}', 'n'),
    ('\u{03B9}', 'i'),
    ('\u{03BA}', 'k'),
    ('\u{03BC}', 'u'),
    ('\u{03BD}', 'v'),
    ('\u{03BF}', 'o'),
    ('\u{03C1}', 'p'),
    ('\u{03C4}', 't'),
    ('\u{03C5}', 'u'),
    ('\u{03C7}', 'x'),
];

/// Precomposed accented Cyrillic and Greek letters, both cases, and the letter
/// of [`LOOK_ALIKES`] each is built on, as inclusive ranges of code points.
/// The list is every one in Unicode 16's Cyrillic, Greek and Greek Extended
/// blocks whose canonical decomposition starts with a listed letter.
const ACCENTED: &[(u32, u32, char)] = &[
    (0x0386, 0x0386, '\u{0391}'),
    (0x0388, 0x0388, '\u{0395}'),
    (0x0389, 0x0389, '\u{0397}'),
    (0x038A, 0x038A, '\u{0399}'),
    (0x038C, 0x038C, '\u{039F}'),
    (0x038E, 0x038E, '\u{03A5}'),
    (0x0390, 0x0390, '\u{03B9}'),
    (0x03AA, 0x03AA, '\u{0399}'),
    (0x03AB, 0x03AB, '\u{03A5}'),
    (0x03AC, 0x03AC, '\u{03B1}'),
    (0x03AD, 0x03AD, '\u{03B5}'),
    (0x03AE, 0x03AE, '\u{03B7}'),
    (0x03AF, 0x03AF, '\u{03B9}'),
    (0x03B0, 0x03B0, '\u{03C5}'),
    (0x03CA, 0x03CA, '\u{03B9}'),
    (0x03CB, 0x03CB, '\u{03C5}'),
    (0x03CC, 0x03CC, '\u{03BF}'),
    (0x03CD, 0x03CD, '\u{03C5}'),
    (0x0400, 0x0401, '\u{0415}'),
    (0x0407, 0x0407, '\u{0406}'),
    (0x040C, 0x040C, '\u{041A}'),
    (0x040E, 0x040E, '\u{0423}'),
    (0x0450, 0x0450, '\u{0435}'),
    (0x045C, 0x045C, '\u{043A}'),
    (0x045E, 0x045E, '\u{0443}'),
    (0x04D0, 0x04D0, '\u{0410}'),
    (0x04D1, 0x04D1, '\u{0430}'),
    (0x04D2, 0x04D2, '\u{0410}'),
    (0x04D3, 0x04D3, '\u{0430}'),
    (0x04D6, 0x04D6, '\u{0415}'),
    (0x04D7, 0x04D7, '\u{0435}'),
    (0x04E6, 0x04E6, '\u{041E}'),
    (0x04E7, 0x04E7, '\u{043E}'),
    (0x04EE, 0x04EE, '\u{0423}'),
    (0x04EF, 0x04EF, '\u{0443}'),
    (0x04F0, 0x04F0, '\u{0423}'),
    (0x04F1, 0x04F1, '\u{0443}'),
    (0x04F2, 0x04F2, '\u{0423}'),
    (0x04F3, 0x04F3, '\u{0443}'),
    (0x1F00, 0x1F07, '\u{03B1}'),
    (0x1F08, 0x1F0F, '\u{0391}'),
    (0x1F10, 0x1F15, '\u{03B5}'),
    (0x1F18, 0x1F1D, '\u{0395}'),
    (0x1F20, 0x1F27, '\u{03B7}'),
    (0x1F28, 0x1F2F, '\u{0397}'),
    (0x1F30, 0x1F37, '\u{03B9}'),
    (0x1F38, 0x1F3F, '\u{0399}'),
    (0x1F40, 0x1F45, '\u{03BF}'),
    (0x1F48, 0x1F4D, '\u{039F}'),
    (0x1F50, 0x1F57, '\u{03C5}'),
    (0x1F59, 0x1F59, '\u{03A5}'),
    (0x1F5B, 0x1F5B, '\u{03A5}'),
    (0x1F5D, 0x1F5D, '\u{03A5}'),
    (0x1F5F, 0x1F5F, '\u{03A5}'),
    (0x1F70, 0x1F71, '\u{03B1}'),
    (0x1F72, 0x1F73, '\u{03B5}'),
    (0x1F74, 0x1F75, '\u{03B7}'),
    (0x1F76, 0x1F77, '\u{03B9}'),
    (0x1F78, 0x1F79, '\u{03BF}'),
    (0x1F7A, 0x1F7B, '\u{03C5}'),
    (0x1F80, 0x1F87, '\u{03B1}'),
    (0x1F88, 0x1F8F, '\u{0391}'),
    (0x1F90, 0x1F97, '\u{03B7}'),
    (0x1F98, 0x1F9F, '\u{0397}'),
    (0x1FB0, 0x1FB4, '\u{03B1}'),
    (0x1FB6, 0x1FB7, '\u{03B1}'),
    (0x1FB8, 0x1FBC, '\u{0391}'),
    (0x1FC2, 0x1FC4, '\u{03B7}'),
    (0x1FC6, 0x1FC7, '\u{03B7}'),
    (0x1FC8, 0x1FC9, '\u{0395}'),
    (0x1FCA, 0x1FCC, '\u{0397}'),
    (0x1FD0, 0x1FD3, '\u{03B9}'),
    (0x1FD6, 0x1FD7, '\u{03B9}'),
    (0x1FD8, 0x1FDB, '\u{0399}'),
    (0x1FE0, 0x1FE3, '\u{03C5}'),
    (0x1FE4, 0x1FE5, '\u{03C1}'),
    (0x1FE6, 0x1FE7, '\u{03C5}'),
    (0x1FE8, 0x1FEB, '\u{03A5}'),
    (0x1FEC, 0x1FEC, '\u{03A1}'),
    (0x1FF8, 0x1FF9, '\u{039F}'),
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
    if c.is_ascii() {
        return None;
    }
    let letter = in_ranges(ACCENTED, c).unwrap_or(c);
    LOOK_ALIKES
        .iter()
        .find(|(from, _)| *from == letter)
        .map(|(_, to)| *to)
}

fn base_letter(c: char) -> Option<char> {
    in_ranges(PRECOMPOSED, c)
}

/// The letter `table` has for `c`. No table lists ASCII, which is most text.
fn in_ranges(table: &[(u32, u32, char)], c: char) -> Option<char> {
    if c.is_ascii() {
        return None;
    }
    let n = u32::from(c);
    let at = table.partition_point(|(_, last, _)| *last < n);
    table
        .get(at)
        .filter(|(first, _, _)| *first <= n)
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

/// The letter or digit a table of runs has for `c`, as text.
fn in_runs(runs: &[(char, &'static str)], c: char) -> Option<&'static str> {
    let after = runs.partition_point(|(first, _)| *first <= c);
    let (first, letters) = runs.get(after.checked_sub(1)?)?;
    let at = usize::try_from(u32::from(c) - u32::from(*first)).ok()?;
    letters.get(at..=at)
}

/// What the wider table has for `c`.
fn wider(c: char) -> Option<&'static str> {
    in_runs(RUNS, c).or_else(|| {
        let at = SEVERAL.binary_search_by_key(&c, |(from, _)| *from).ok()?;
        SEVERAL.get(at).map(|(_, to)| *to)
    })
}

/// One character, after `narrow`, pushed in folded form, with what `wider`
/// has for a letter the fold's own tables don't list.
fn push_folded(out: &mut String, c: char, wider: fn(char) -> Option<&'static str>) {
    if c.is_ascii() {
        out.push(c.to_ascii_lowercase());
        return;
    }
    if let Some(latin) = look_alike(c) {
        out.push(latin);
        return;
    }
    if let Some(letters) = wider(c) {
        out.push_str(letters);
        return;
    }
    for lower in c.to_lowercase() {
        if let Some(latin) = look_alike(lower).or_else(|| base_letter(lower)) {
            out.push(latin);
        } else if let Some(letters) = wider(lower) {
            out.push_str(letters);
        } else if !is_combining(lower) {
            out.push(lower);
        }
    }
}

/// How a letter shown as a symbol reads.
#[derive(Clone, Copy)]
enum Symbols {
    /// As a word of its own, with the symbols beside it.
    Words,
    /// As a letter of the word it stands in.
    Letters,
    /// As a mark, which ends a word.
    Marks,
    /// A flag's letters as marks and any other as a letter of its word, as a
    /// person reads a text that holds both.
    FlagsAsMarks,
    /// As a mark, and the wider table isn't read either: the fold's own
    /// tables alone. A letter only the wider table lists still ends an address
    /// or a call beside it, where every other way makes it a part of one.
    OwnTables,
}

/// The folded form of `s`; see the module docs. Whitespace runs become one
/// space, and leading and trailing whitespace goes.
pub fn fold(s: &str) -> String {
    fold_with(s, Symbols::Words)
}

/// `texts` folded, once for each way to read letters shown as symbols, since
/// a reader can't tell which is meant, and once with the fold's own tables
/// alone. [`fold`]'s own comes first, and is the only one when no text holds
/// such a symbol or a letter of the wider table.
pub(crate) fn readings(texts: &[&str]) -> Vec<Vec<String>> {
    let each = |how| texts.iter().map(|t| fold_with(t, how)).collect();
    let mut all = vec![each(Symbols::Words)];
    let symbol = |c| in_runs(look_alikes::SYMBOLS, c).is_some();
    if texts.iter().any(|t| t.chars().any(symbol)) {
        all.extend([each(Symbols::Letters), each(Symbols::Marks)]);
        let holds = |flag| {
            let one = |c| symbol(c) && is_flag(c) == flag;
            texts.iter().any(|t| t.chars().any(one))
        };
        if holds(true) && holds(false) {
            all.push(each(Symbols::FlagsAsMarks));
        }
    }
    if !texts.iter().all(|t| t.is_ascii()) {
        let own = each(Symbols::OwnTables);
        if !all.contains(&own) {
            all.push(own);
        }
    }
    all
}

/// Whether `c` is one of the letters that make a flag in pairs.
fn is_flag(c: char) -> bool {
    ('\u{1F1E6}'..='\u{1F1FF}').contains(&c)
}

fn fold_with(s: &str, how: Symbols) -> String {
    let table = match how {
        Symbols::OwnTables => |_| None,
        _ => wider,
    };
    let mut folded = String::with_capacity(s.len());
    let mut in_symbols = false;
    for c in s.chars() {
        let symbol = in_runs(look_alikes::SYMBOLS, c);
        if symbol.is_some() != in_symbols {
            in_symbols = symbol.is_some();
            if matches!(how, Symbols::Words) {
                folded.push(' ');
            }
        }
        match symbol {
            Some(_) if matches!(how, Symbols::Marks | Symbols::OwnTables) => folded.push(c),
            Some(_) if matches!(how, Symbols::FlagsAsMarks) && is_flag(c) => folded.push(c),
            Some(letter) => folded.push_str(letter),
            None => push_folded(&mut folded, narrow(c), table),
        }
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
    use super::{
        ACCENTED, COMBINING, LOOK_ALIKES, PRECOMPOSED, fold, in_ranges, is_combining, look_alike,
        readings, wider,
    };
    use crate::look_alikes::{RUNS, SEVERAL, SYMBOLS};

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
        for pair in ACCENTED.windows(2) {
            assert!(pair[0].1 < pair[1].0);
        }
        // ASCII is passed over before the tables are read.
        assert!(LOOK_ALIKES.iter().all(|(from, _)| !from.is_ascii()));
        assert!(PRECOMPOSED[0].0 > 0x7F && ACCENTED[0].0 > 0x7F);
    }

    #[test]
    fn a_letters_other_case_folds_to_a_latin_letter_when_the_letter_does() {
        let latin = |s: String| {
            let once = fold(&s);
            assert!(
                once.len() == 1 && once.bytes().all(|b| b.is_ascii_lowercase()),
                "{s} folds to {once}"
            );
        };
        for (c, _) in LOOK_ALIKES {
            latin(c.to_lowercase().to_string());
            latin(c.to_uppercase().to_string().chars().take(1).collect());
        }
    }

    #[test]
    fn an_accented_look_alike_folds_as_the_letter_it_is_built_on() {
        for (first, last, letter) in ACCENTED {
            assert!(LOOK_ALIKES.iter().any(|(from, _)| from == letter));
            for n in *first..=*last {
                let c = char::from_u32(n).unwrap();
                assert_eq!(fold(&c.to_string()), fold(&letter.to_string()), "{c}");
            }
        }
    }

    #[test]
    fn every_table_entry_is_a_fixed_point_after_one_fold() {
        // An accented letter folds as its letter does, which the first loop
        // covers.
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

    /// Every character of the wider table's runs, with its letter.
    fn in_order(runs: &[(char, &'static str)]) -> Vec<(char, String)> {
        let each = |(first, letters): &(char, &'static str)| {
            let from = u32::from(*first);
            letters
                .chars()
                .zip(from..)
                .map(|(l, n)| (char::from_u32(n).unwrap(), l.to_string()))
                .collect::<Vec<_>>()
        };
        runs.iter().flat_map(each).collect()
    }

    #[test]
    fn the_wider_table_is_sorted_and_repeats_nothing() {
        for runs in [RUNS, SEVERAL, SYMBOLS] {
            assert!(runs.iter().all(|(from, to)| {
                !from.is_ascii()
                    && !to.is_empty()
                    && to
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            }));
        }
        for all in [in_order(RUNS), in_order(SYMBOLS)] {
            assert!(all.windows(2).all(|w| w[0].0 < w[1].0));
        }
        assert!(SEVERAL.windows(2).all(|w| w[0].0 < w[1].0));
        for (from, _) in in_order(RUNS) {
            assert!(look_alike(from).is_none() && in_ranges(PRECOMPOSED, from).is_none());
            assert!(!SEVERAL.iter().any(|(c, _)| *c == from), "{from}");
        }
    }

    #[test]
    fn every_character_of_the_wider_table_folds_to_its_letters() {
        let several = SEVERAL.iter().map(|(c, to)| (*c, (*to).to_owned()));
        for (from, to) in in_order(RUNS)
            .into_iter()
            .chain(several)
            .chain(in_order(SYMBOLS))
        {
            assert_eq!(fold(&from.to_string()), to, "{from}");
        }
    }

    #[test]
    fn a_letter_and_its_other_case_both_fold_to_latin_or_neither_does() {
        let plain = |s: String| fold(&s).is_ascii();
        for c in ('\u{80}'..=char::MAX).filter(|c| c.is_alphabetic() && !is_combining(*c)) {
            let (lower, upper) = (c.to_lowercase(), c.to_uppercase());
            // `ß` has no capital of one letter, and so on.
            if lower.len() == 1 && upper.len() == 1 {
                assert_eq!(plain(c.to_string()), plain(lower.to_string()), "{c}");
                assert_eq!(plain(c.to_string()), plain(upper.to_string()), "{c}");
            }
        }
    }

    #[test]
    fn only_letters_and_numbers_are_in_the_wider_table() {
        for n in 0x80..=u32::from(char::MAX) {
            if let Some(c) = char::from_u32(n).filter(|c| wider(*c).is_some()) {
                assert!(c.is_alphanumeric(), "{c}");
            }
        }
        for (c, _) in in_order(SYMBOLS) {
            assert!(!c.is_alphanumeric(), "{c}");
        }
    }

    /// Worked out from where Unicode puts each alphabet, not from the table.
    #[test]
    fn every_styled_alphabet_and_set_of_digits_is_whole_and_in_order() {
        // Reserved in the mathematical block: these letters are elsewhere.
        let elsewhere = [
            0x1D455, 0x1D49D, 0x1D4A0, 0x1D4A1, 0x1D4A3, 0x1D4A4, 0x1D4A7, 0x1D4A8, 0x1D4AD,
            0x1D4BA, 0x1D4BC, 0x1D4C4, 0x1D506, 0x1D50B, 0x1D50C, 0x1D515, 0x1D51D, 0x1D53A,
            0x1D53F, 0x1D545, 0x1D547, 0x1D548, 0x1D549, 0x1D551,
        ];
        let sets = [
            (0x1D400..=0x1D6A3, "abcdefghijklmnopqrstuvwxyz"),
            (0x249C..=0x24E9, "abcdefghijklmnopqrstuvwxyz"),
            (0x1F110..=0x1F129, "abcdefghijklmnopqrstuvwxyz"),
            (0x1F130..=0x1F149, "abcdefghijklmnopqrstuvwxyz"),
            (0x1F150..=0x1F169, "abcdefghijklmnopqrstuvwxyz"),
            (0x1F170..=0x1F189, "abcdefghijklmnopqrstuvwxyz"),
            (0x1F1E6..=0x1F1FF, "abcdefghijklmnopqrstuvwxyz"),
            (0x1CCD6..=0x1CCEF, "abcdefghijklmnopqrstuvwxyz"),
            (0x1D7CE..=0x1D7FF, "0123456789"),
            (0x1CCF0..=0x1CCF9, "0123456789"),
        ];
        for (set, letters) in sets {
            for (n, letter) in set.zip(letters.chars().cycle()) {
                if !elsewhere.contains(&n) {
                    let c = char::from_u32(n).unwrap();
                    assert_eq!(fold(&c.to_string()), letter.to_string(), "{n:X}");
                }
            }
        }
        assert_eq!(fold("ℎℬℰℱℋℐℒℳℛℯℊℴℭℌℑℜℨℂℍℕℙℚℝℤ"), "hbefhilmregochirzchnpqrz");
    }

    #[test]
    fn a_letter_with_its_mark_built_in_folds_as_with_the_mark_after_it() {
        for (one, two) in [
            ("ǣǢǽǼ", "æ\u{304}Æ\u{304}æ\u{301}Æ\u{301}"),
            ("ѓЃ", "г\u{301}Г\u{301}"),
            ("ѷѶ", "ѵ\u{30F}Ѵ\u{30F}"),
            ("ӫӪ", "ө\u{308}Ө\u{308}"),
            ("ǭ", "o\u{328}\u{304}"),
        ] {
            assert_eq!(fold(one), fold(two));
            assert!(fold(one).is_ascii(), "{one}");
        }
    }

    #[test]
    fn small_digits_ligatures_and_raised_small_capitals_are_there() {
        for (from, to) in [
            ("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789"),
            ("₀₁₂₃₄₅₆₇₈₉", "0123456789"),
            ("⓪①②③④⑤⑥⑦⑧⑨⑩⑳㊿", "0123456789102050"),
            ("ﬀﬁﬂﬃﬄﬅﬆæœĳ", "fffiflffifflststaeoeij"),
            ("ⅠⅤⅩⅬⅭⅮⅯⅧ", "ivxlcdmviii"),
            ("ᶦᶫᶰᶸ", "ilnu"),
        ] {
            assert_eq!(fold(from), to);
        }
    }

    #[test]
    fn a_text_has_a_reading_for_each_way_its_symbols_can_be_meant() {
        assert_eq!(readings(&["Plain", "text"]), [["plain", "text"]]);
        assert_eq!(
            readings(&["⒮ign", "Text"]),
            [["s ign", "text"], ["sign", "text"], ["⒮ign", "text"]]
        );
        assert_eq!(readings(&["Sign🇩🇪"]), [["sign de"], ["signde"], ["sign🇩🇪"]]);
        assert_eq!(
            readings(&["⒮ign", "Text🇩🇪"]),
            [
                ["s ign", "text de"],
                ["sign", "textde"],
                ["⒮ign", "text🇩🇪"],
                ["sign", "text🇩🇪"]
            ]
        );
        assert_eq!(
            readings(&["ᶦ１", "Résumé"]),
            [["i1", "resume"], ["ᶦ1", "resume"]]
        );
        assert_eq!(
            readings(&["⒮ᶦgn"]),
            [["s ign"], ["sign"], ["⒮ign"], ["⒮ᶦgn"]]
        );
    }

    #[test]
    fn a_letter_shown_as_a_symbol_is_a_word_of_its_own() {
        assert_eq!(fold("⒮⒤⒢⒩ the form"), "sign the form");
        assert_eq!(fold("Release🇩🇪notes"), "release de notes");
        assert_eq!(fold("Notes ⒜"), "notes a");
    }
}
