//! Letters the display-name check reads beyond the fold: the small forms
//! the fold's look-alike table leaves out, and accented Cyrillic and Greek.
//!
//! They stay out of [`fold`](crate::fold::fold) on purpose. The fold also
//! makes the duplicate keys and checks Poll labels and link texts, and a
//! stored Post is checked again when it is read, so adding them there would
//! change keys and could refuse a stored Post. `repertoire-core`'s fold has
//! these letters itself (FU-176 covers the copies).

/// Small letters the fold has only the capital of, and the Latin letter each
/// looks like.
const SMALL: &[(char, char)] = &[
    ('\u{0432}', 'b'),
    ('\u{043A}', 'k'),
    ('\u{043C}', 'm'),
    ('\u{043D}', 'h'),
    ('\u{0442}', 't'),
    ('\u{03B2}', 'b'),
    ('\u{03B5}', 'e'),
    ('\u{03B6}', 'z'),
    ('\u{03B7}', 'n'),
    ('\u{03BC}', 'u'),
];

/// Precomposed accented Cyrillic and Greek letters, both cases, and the letter
/// each is built on, as inclusive ranges of code points. The list is every one
/// in Unicode 16's Cyrillic, Greek and Greek Extended blocks whose canonical
/// decomposition starts with a letter that looks like a Latin one here.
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

/// `c` without its accent, as a Latin letter if [`SMALL`] has it. Any other
/// look-alike is left for the fold.
pub(crate) fn plain_letter(c: char) -> char {
    let n = u32::from(c);
    let letter = ACCENTED
        .iter()
        .find(|(first, last, _)| (*first..=*last).contains(&n))
        .map_or(c, |(_, _, letter)| *letter);
    SMALL
        .iter()
        .find(|(from, _)| *from == letter)
        .map_or(letter, |(_, to)| *to)
}

#[cfg(test)]
mod tests {
    use super::{ACCENTED, SMALL, plain_letter};
    use crate::fold::fold;

    #[test]
    fn every_listed_letter_reads_as_one_latin_letter() {
        let accented = ACCENTED
            .iter()
            .flat_map(|(first, last, _)| *first..=*last)
            .map(|n| char::from_u32(n).unwrap());
        for c in accented.chain(SMALL.iter().map(|(c, _)| *c)) {
            let read = fold(&plain_letter(c).to_string());
            assert!(
                read.len() == 1 && read.bytes().all(|b| b.is_ascii_lowercase()),
                "{c} reads as {read}"
            );
        }
        for pair in ACCENTED.windows(2) {
            assert!(pair[0].1 < pair[1].0);
        }
    }
}
