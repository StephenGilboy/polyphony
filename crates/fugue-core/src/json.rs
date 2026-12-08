//! The strict JSON reader and the walk helpers every check uses.
//!
//! A copy of Antiphon's reader (FU-073 now covers three crates), taking
//! bytes. `read` checks, in this order and before any domain rule: the byte
//! length, UTF-8, the nesting depth with a byte scan, then parses into [`J`],
//! which keeps every key of every object (so a duplicate is seen, not
//! silently dropped), refuses duplicate and reserved keys, and finally
//! refuses any key or string holding a refused character
//! (`counterpoint::refused`). `\n` and `\t` pass that last scan; the field
//! checks decide where they may appear. The walk helpers read fields and scalars, pushing every
//! problem with its path into a [`Problems`] list and carrying on.

use std::collections::BTreeSet;
use std::fmt;

use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};

use crate::error::{FugueError, Problems, Rule, field, index, key};
use crate::limits::MAX_DEPTH;

/// Keys refused anywhere: they reach a JavaScript prototype when the JSON is
/// read into a plain object on the TypeScript side.
pub(crate) const RESERVED_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// A parsed JSON value that keeps every key of every object, in order.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum J {
    Null,
    Bool(bool),
    Int(i128),
    Float(f64),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

impl J {
    /// The value as an echo, for scalars only.
    fn sample(&self) -> Option<String> {
        match self {
            J::Null => Some("null".to_owned()),
            J::Bool(b) => Some(b.to_string()),
            J::Int(i) => Some(i.to_string()),
            J::Float(f) => Some(
                serde_json::Number::from_f64(*f)
                    .map_or_else(|| "NaN".to_owned(), |n| n.to_string()),
            ),
            J::Str(s) => Some(s.clone()),
            J::Arr(_) | J::Obj(_) => None,
        }
    }
}

impl<'de> Deserialize<'de> for J {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(JVisitor)
    }
}

struct JVisitor;

impl<'de> Visitor<'de> for JVisitor {
    type Value = J;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("any JSON value")
    }

    fn visit_bool<E: de::Error>(self, v: bool) -> Result<J, E> {
        Ok(J::Bool(v))
    }

    fn visit_i64<E: de::Error>(self, v: i64) -> Result<J, E> {
        Ok(J::Int(i128::from(v)))
    }

    fn visit_u64<E: de::Error>(self, v: u64) -> Result<J, E> {
        Ok(J::Int(i128::from(v)))
    }

    fn visit_f64<E: de::Error>(self, v: f64) -> Result<J, E> {
        Ok(J::Float(v))
    }

    fn visit_str<E: de::Error>(self, v: &str) -> Result<J, E> {
        Ok(J::Str(v.to_owned()))
    }

    fn visit_string<E: de::Error>(self, v: String) -> Result<J, E> {
        Ok(J::Str(v))
    }

    fn visit_unit<E: de::Error>(self) -> Result<J, E> {
        Ok(J::Null)
    }

    fn visit_none<E: de::Error>(self) -> Result<J, E> {
        Ok(J::Null)
    }

    fn visit_some<D: Deserializer<'de>>(self, deserializer: D) -> Result<J, D::Error> {
        J::deserialize(deserializer)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<J, A::Error> {
        let mut items = Vec::new();
        while let Some(item) = seq.next_element::<J>()? {
            items.push(item);
        }
        Ok(J::Arr(items))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<J, A::Error> {
        let mut pairs = Vec::new();
        while let Some(k) = map.next_key::<String>()? {
            let v = map.next_value::<J>()?;
            pairs.push((k, v));
        }
        Ok(J::Obj(pairs))
    }
}

/// Whether the nesting of `[` and `{` in `bytes` passes `limit`. Brackets
/// inside strings don't count, and a backslash inside a string skips the next
/// byte. UTF-8 continuation bytes are all >= 0x80, so they never look like
/// `"`, `\` or a bracket. Malformed input is left for the parser.
pub(crate) fn too_deep(bytes: &[u8], limit: usize) -> bool {
    let mut in_string = false;
    let mut escaped = false;
    let mut depth: usize = 0;
    for &b in bytes {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
        } else {
            match b {
                b'"' => in_string = true,
                b'[' | b'{' => {
                    depth += 1;
                    if depth > limit {
                        return true;
                    }
                }
                b']' | b'}' => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
    }
    false
}

/// Reads `bytes` strictly: at most `max_bytes`, valid UTF-8, nested at most
/// `MAX_DEPTH`, valid JSON, no duplicate or reserved key anywhere, and no
/// refused character in any key or string.
pub(crate) fn read(bytes: &[u8], max_bytes: usize) -> Result<J, Vec<FugueError>> {
    if bytes.len() > max_bytes {
        return Err(vec![FugueError::new("$", Rule::TooLarge)]);
    }
    let Ok(json) = std::str::from_utf8(bytes) else {
        return Err(vec![FugueError::new("$", Rule::InvalidUtf8)]);
    };
    if too_deep(bytes, MAX_DEPTH) {
        return Err(vec![FugueError::new("$", Rule::TooDeep)]);
    }
    let value: J = serde_json::from_str(json).map_err(|e| {
        vec![FugueError {
            path: "$".to_owned(),
            rule: Rule::MalformedJson,
            sample: Some(format!("line {} column {}", e.line(), e.column())),
            hint: None,
        }]
    })?;
    let mut problems = Problems::new();
    check_keys(&mut problems, &value, "$");
    if problems.is_empty() {
        check_characters(&mut problems, &value, "$");
    }
    if problems.is_empty() {
        Ok(value)
    } else {
        Err(problems.into_vec())
    }
}

/// Whether `c` is refused everywhere: in Counterpoint's table and not `\n`
/// or `\t`, which the field checks allow in some texts.
fn refused_everywhere(c: char) -> bool {
    c != '\n' && c != '\t' && counterpoint::refused::is_refused(c)
}

/// Refuses every key and string holding a refused character, before any
/// other rule looks at the value. Bounded recursion, as `check_keys`.
fn check_characters(p: &mut Problems, v: &J, path: &str) {
    match v {
        J::Str(s) => {
            if s.chars().any(refused_everywhere) {
                p.push(FugueError::with_sample(path, Rule::RefusedCharacter, s));
            }
        }
        J::Arr(items) => {
            for (i, item) in items.iter().enumerate() {
                check_characters(p, item, &index(path, i));
            }
        }
        J::Obj(pairs) => {
            for (k, item) in pairs {
                let child = key(path, k);
                if k.chars().any(refused_everywhere) {
                    p.push(FugueError::new(child.clone(), Rule::RefusedCharacter));
                }
                check_characters(p, item, &child);
            }
        }
        _ => {}
    }
}

/// Refuses duplicate and reserved keys at every depth. The JSON is at most
/// `MAX_DEPTH` deep, so the recursion is bounded.
fn check_keys(p: &mut Problems, v: &J, path: &str) {
    match v {
        J::Arr(items) => {
            for (i, item) in items.iter().enumerate() {
                check_keys(p, item, &index(path, i));
            }
        }
        J::Obj(pairs) => {
            let mut seen = BTreeSet::new();
            for (k, item) in pairs {
                let child = key(path, k);
                if RESERVED_KEYS.contains(&k.as_str()) {
                    p.push(FugueError::new(child.clone(), Rule::ReservedKey));
                }
                if !seen.insert(k.as_str()) {
                    p.push(FugueError::new(child.clone(), Rule::DuplicateKey));
                }
                check_keys(p, item, &child);
            }
        }
        _ => {}
    }
}

// ------------------------------------------------------------- walk helpers

/// An object whose fields were checked against a fixed set.
pub(crate) struct Obj<'a> {
    pairs: &'a [(String, J)],
}

impl<'a> Obj<'a> {
    pub(crate) fn get(&self, name: &str) -> Option<&'a J> {
        self.pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v)
    }
}

/// Reads an object with `required` and `optional` fields, reporting unknown
/// and missing ones. Returns the object even then, so its known fields are
/// still checked.
pub(crate) fn object<'a>(
    p: &mut Problems,
    v: &'a J,
    path: &str,
    required: &[&str],
    optional: &[&str],
) -> Option<Obj<'a>> {
    let J::Obj(pairs) = v else {
        p.push(wrong_type(v, path));
        return None;
    };
    for (k, _) in pairs {
        if !required.contains(&k.as_str()) && !optional.contains(&k.as_str()) {
            p.push(FugueError::new(key(path, k), Rule::UnknownField));
        }
    }
    for name in required {
        if !pairs.iter().any(|(k, _)| k == name) {
            p.push(FugueError::new(field(path, name), Rule::MissingField));
        }
    }
    Some(Obj { pairs })
}

/// A list of at most `max` items. A longer list is refused and its items are
/// not checked, so oversized input is refused before any further work.
pub(crate) fn array<'a>(p: &mut Problems, v: &'a J, path: &str, max: usize) -> Option<&'a [J]> {
    let J::Arr(items) = v else {
        p.push(wrong_type(v, path));
        return None;
    };
    if items.len() > max {
        p.push(FugueError::new(path, Rule::TooMany));
        return None;
    }
    Some(items)
}

/// The `wrong_type` problem, echoing a scalar value.
pub(crate) fn wrong_type(v: &J, path: &str) -> FugueError {
    match v.sample() {
        Some(s) => FugueError::with_sample(path, Rule::WrongType, &s),
        None => FugueError::new(path, Rule::WrongType),
    }
}

/// A whole number in `min..=max`. A fraction, an exponent form, `-0` and
/// anything past `u64` arrive as floats and are `not_an_integer`.
pub(crate) fn int(p: &mut Problems, v: &J, path: &str, min: i64, max: i64) -> Option<i64> {
    match v {
        J::Int(i) => {
            if (i128::from(min)..=i128::from(max)).contains(i) {
                i64::try_from(*i).ok()
            } else {
                p.push(FugueError::with_sample(
                    path,
                    Rule::OutOfRange,
                    &i.to_string(),
                ));
                None
            }
        }
        J::Float(_) => {
            let s = v.sample().unwrap_or_default();
            p.push(FugueError::with_sample(path, Rule::NotAnInteger, &s));
            None
        }
        _ => {
            p.push(wrong_type(v, path));
            None
        }
    }
}

/// A string.
pub(crate) fn string<'a>(p: &mut Problems, v: &'a J, path: &str) -> Option<&'a str> {
    match v {
        J::Str(s) => Some(s),
        _ => {
            p.push(wrong_type(v, path));
            None
        }
    }
}

/// One word from a fixed set, e.g. a `kind`.
pub(crate) fn word<'a>(p: &mut Problems, v: &'a J, path: &str, words: &[&str]) -> Option<&'a str> {
    let s = string(p, v, path)?;
    if words.contains(&s) {
        Some(s)
    } else {
        p.push(FugueError::with_sample(path, Rule::WrongType, s));
        None
    }
}

/// A value parsed by `parse`, which reports its own problem with a sample.
pub(crate) fn parsed<T>(
    p: &mut Problems,
    v: &J,
    path: &str,
    parse: impl FnOnce(&str) -> Result<T, Rule>,
) -> Option<T> {
    let s = string(p, v, path)?;
    match parse(s) {
        Ok(t) => Some(t),
        Err(rule) => {
            p.push(FugueError::with_sample(path, rule, s));
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{J, too_deep};
    use crate::limits::MAX_DEPTH;

    #[test]
    fn brackets_inside_strings_do_not_count() {
        let json = format!(r#"{{"{}": "\"{}"}}"#, "[".repeat(40), "{".repeat(40));
        assert!(!too_deep(json.as_bytes(), MAX_DEPTH));
    }

    #[test]
    fn an_escaped_backslash_before_a_quote_ends_the_string() {
        let json = format!(r#"["a\\", {}"#, "[".repeat(40));
        assert!(too_deep(json.as_bytes(), MAX_DEPTH));
    }

    #[test]
    fn depth_at_the_limit_passes_and_one_more_fails() {
        let at = format!("{}{}", "[".repeat(MAX_DEPTH), "]".repeat(MAX_DEPTH));
        let over = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert!(!too_deep(at.as_bytes(), MAX_DEPTH));
        assert!(too_deep(over.as_bytes(), MAX_DEPTH));
    }

    #[test]
    fn serde_json_reads_minus_zero_and_huge_integers_as_floats() {
        for text in ["-0", "1.0", "1e3", "18446744073709551616"] {
            let j: J = serde_json::from_str(text).unwrap();
            assert!(matches!(j, J::Float(_)), "{text} read as {j:?}");
        }
    }
}
