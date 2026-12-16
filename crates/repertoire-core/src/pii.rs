//! The email address and phone number net (D-51, D-347).
//!
//! A copy of `fugue-core`'s `net.rs` (itself a copy of Arpeggio's), the
//! email and phone part only, unchanged. FU-176 moves one net into
//! Counterpoint. The tests read Arpeggio's vector file
//! (`crates/arpeggio-core/tests/fixtures/pii_vectors.json`) so the copies
//! can't drift without a red test. A net, not the boundary.

/// The at-signs: `@`, full-width `＠` (U+FF20) and small `﹫` (U+FE6B).
fn is_at(c: char) -> bool {
    matches!(c, '@' | '\u{FF20}' | '\u{FE6B}')
}

fn is_label_char(c: char) -> bool {
    c.is_alphanumeric() || c == '-'
}

/// Whether `s` holds an email address: one or more non-whitespace characters
/// (any script), an at-sign, a domain label of letters, digits or `-`, and
/// at least one more `.label`. So `/@name` and `@handle` pass, and
/// `name@host.example` is refused.
pub fn contains_email_address(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    chars.iter().enumerate().any(|(i, &c)| {
        if !is_at(c) {
            return false;
        }
        let local = i > 0 && chars.get(i - 1).is_some_and(|p| !p.is_whitespace());
        local && domain_follows(chars.get(i + 1..).unwrap_or_default())
    })
}

/// Whether `rest` starts with `label(.label)+`.
fn domain_follows(rest: &[char]) -> bool {
    let mut i = 0;
    let mut labels = 0;
    loop {
        let start = i;
        while rest.get(i).is_some_and(|c| is_label_char(*c)) {
            i += 1;
        }
        if i == start {
            return false;
        }
        labels += 1;
        if labels >= 2 {
            return true;
        }
        if rest.get(i) == Some(&'.') {
            i += 1;
        } else {
            return false;
        }
    }
}

fn is_digit(c: char) -> bool {
    c.is_ascii_digit() || ('\u{FF10}'..='\u{FF19}').contains(&c)
}

fn is_separator(c: char) -> bool {
    matches!(c, ' ' | '.' | '-' | '(' | ')')
}

/// Whether `s` holds a phone number: a run that is an optional `+`, an
/// optional `(`, then digits, where consecutive digits are separated by at
/// most two characters from space, `.`, `-`, `(` and `)`. A run is a phone
/// number when it holds at least 10 digits, or starts with `+` and holds at
/// least 8. So `(555) 123-4567` is refused, and `2019-2024`, `2019 - 2024`
/// and `2024-03-15` pass.
pub fn contains_phone_number(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let start = i;
        let mut j = i;
        let plus = chars.get(j) == Some(&'+');
        if plus {
            j += 1;
        }
        if chars.get(j) == Some(&'(') {
            j += 1;
        }
        if !chars.get(j).is_some_and(|c| is_digit(*c)) {
            i = start + 1;
            continue;
        }
        let mut digits = 0;
        loop {
            while chars.get(j).is_some_and(|c| is_digit(*c)) {
                digits += 1;
                j += 1;
            }
            let mut k = j;
            while k - j < 2 && chars.get(k).is_some_and(|c| is_separator(*c)) {
                k += 1;
            }
            if k > j && chars.get(k).is_some_and(|c| is_digit(*c)) {
                j = k;
            } else {
                break;
            }
        }
        if digits >= 10 || (plus && digits >= 8) {
            return true;
        }
        i = j.max(start + 1);
    }
    false
}
