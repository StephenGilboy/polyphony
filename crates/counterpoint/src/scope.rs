//! Scopes, Verbs and Scope sets.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::BTreeSet;
use std::fmt;
use std::hash::{Hash, Hasher};
use std::str::FromStr;

use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};

use crate::error::CounterpointError;
use crate::ids::{MotifId, is_name};

/// What a Scope lets its holder do within one Motif: 1 to 32 characters,
/// lower-case ASCII letters, digits and `_`, starting with a letter.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Verb(String);

impl Verb {
    /// The Verb as a string.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<&str> for Verb {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        if is_name(s) {
            Ok(Self(s.to_owned()))
        } else {
            Err(CounterpointError::invalid_name("Verb", s))
        }
    }
}

impl TryFrom<String> for Verb {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        if is_name(&s) {
            Ok(Self(s))
        } else {
            Err(CounterpointError::invalid_name("Verb", &s))
        }
    }
}

impl FromStr for Verb {
    type Err = CounterpointError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::try_from(s)
    }
}

impl From<Verb> for String {
    fn from(verb: Verb) -> String {
        verb.0
    }
}

impl AsRef<str> for Verb {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Verb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for Verb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Verb({:?})", self.0)
    }
}

impl JsonSchema for Verb {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Verb")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^[a-z][a-z0-9_]{0,31}$",
            "minLength": 1,
            "maxLength": 32,
        })
    }
}

/// A named permission, `<motif>:<verb>`, e.g. `tonic:read`: a Motif id,
/// exactly one `:`, and a Verb. Nothing else: no whitespace, no wildcard, no
/// second `:`.
///
/// Equality, order and hashing come from the string, so Scopes sort the same
/// way as their strings (`a1:x` before `a:x`, because `:` sorts above
/// the digits).
///
/// ```
/// use counterpoint::Scope;
///
/// let scope = Scope::try_from("tonic:read").unwrap();
/// assert_eq!(scope.motif().as_str(), "tonic");
/// assert_eq!(scope.verb().as_str(), "read");
/// assert!(Scope::try_from("tonic:*").is_err());
/// assert!(Scope::try_from(" tonic:read").is_err());
/// ```
#[derive(Clone, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Scope {
    full: String,
    motif: MotifId,
    verb: Verb,
}

impl Scope {
    /// The Scope `<motif>:<verb>`.
    pub fn new(motif: MotifId, verb: Verb) -> Self {
        let full = format!("{motif}:{verb}");
        Self { full, motif, verb }
    }

    /// The Motif this Scope belongs to.
    pub fn motif(&self) -> &MotifId {
        &self.motif
    }

    /// What this Scope allows within its Motif.
    pub fn verb(&self) -> &Verb {
        &self.verb
    }

    /// The Scope as a string.
    pub fn as_str(&self) -> &str {
        &self.full
    }

    fn parse(s: &str) -> Option<(MotifId, Verb)> {
        let (motif, verb) = s.split_once(':')?;
        Some((MotifId::try_from(motif).ok()?, Verb::try_from(verb).ok()?))
    }
}

impl TryFrom<&str> for Scope {
    type Error = CounterpointError;
    fn try_from(s: &str) -> Result<Self, Self::Error> {
        match Self::parse(s) {
            Some((motif, verb)) => Ok(Self {
                full: s.to_owned(),
                motif,
                verb,
            }),
            None => Err(CounterpointError::invalid_name("Scope", s)),
        }
    }
}

impl TryFrom<String> for Scope {
    type Error = CounterpointError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        match Self::parse(&s) {
            Some((motif, verb)) => Ok(Self {
                full: s,
                motif,
                verb,
            }),
            None => Err(CounterpointError::invalid_name("Scope", &s)),
        }
    }
}

impl FromStr for Scope {
    type Err = CounterpointError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::try_from(s)
    }
}

impl From<Scope> for String {
    fn from(scope: Scope) -> String {
        scope.full
    }
}

impl AsRef<str> for Scope {
    fn as_ref(&self) -> &str {
        &self.full
    }
}

impl PartialEq for Scope {
    fn eq(&self, other: &Self) -> bool {
        self.full == other.full
    }
}

impl Eq for Scope {}

impl PartialOrd for Scope {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Scope {
    fn cmp(&self, other: &Self) -> Ordering {
        self.full.cmp(&other.full)
    }
}

impl Hash for Scope {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.full.hash(state);
    }
}

impl fmt::Display for Scope {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.full)
    }
}

impl fmt::Debug for Scope {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Scope({:?})", self.full)
    }
}

impl JsonSchema for Scope {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("Scope")
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "type": "string",
            "pattern": "^[a-z][a-z0-9_]{0,31}:[a-z][a-z0-9_]{0,31}$",
            "minLength": 3,
            "maxLength": 65,
        })
    }
}

/// A set of Scopes, kept in ascending string order.
///
/// There is no Scope hierarchy: [`ScopeSet::allows`] is an exact match, so
/// `tonic:read` does not allow `tonic:read_all`, and there are no wildcards.
///
/// Its JSON form is an array of Scope strings in strictly ascending string
/// order. An array with a Scope twice is refused (`DuplicateScope`), and so is
/// one out of order (`UnsortedScopeSet`), so one Scope set has exactly one
/// JSON spelling; serialising always writes it sorted.
#[derive(Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "Vec<String>", into = "Vec<String>")]
pub struct ScopeSet(BTreeSet<Scope>);

impl ScopeSet {
    /// The set with no Scopes.
    pub fn empty() -> Self {
        Self(BTreeSet::new())
    }

    /// The Scopes in both sets.
    pub fn intersection(&self, other: &ScopeSet) -> ScopeSet {
        Self(self.0.intersection(&other.0).cloned().collect())
    }

    /// Whether the set holds exactly this Scope. No hierarchy, no wildcard,
    /// no prefix match.
    ///
    /// ```
    /// use counterpoint::{Scope, ScopeSet};
    ///
    /// let read = Scope::try_from("tonic:read").unwrap();
    /// let read_all = Scope::try_from("tonic:read_all").unwrap();
    /// let set: ScopeSet = [read.clone()].into_iter().collect();
    /// assert!(set.allows(&read));
    /// assert!(!set.allows(&read_all));
    /// ```
    pub fn allows(&self, scope: &Scope) -> bool {
        self.0.contains(scope)
    }

    /// The Scopes in ascending string order.
    pub fn iter(&self) -> impl Iterator<Item = &Scope> {
        self.0.iter()
    }

    /// How many Scopes the set holds.
    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// Whether the set holds no Scopes.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The OAuth `scope` form (RFC 6749 §3.3): the Scopes in ascending string
    /// order, separated by single spaces. The empty set gives `""`.
    pub fn to_oauth_string(&self) -> String {
        let mut out = String::new();
        for (i, scope) in self.0.iter().enumerate() {
            if i > 0 {
                out.push(' ');
            }
            out.push_str(scope.as_str());
        }
        out
    }

    /// Parses the OAuth `scope` form: Scopes separated by single spaces, in
    /// any order, duplicates collapsed (RFC 6749 says order is irrelevant).
    /// An empty token (leading, trailing or double space), a tab or any other
    /// separator, or a token that isn't one of our Scopes is refused; this
    /// includes OAuth-level tokens such as `offline_access`.
    ///
    /// `""` parses as the empty set, so [`ScopeSet::to_oauth_string`] round
    /// trips. RFC 6749 needs at least one token when `scope` is present, so an
    /// empty request is the caller's to treat as "nothing requested".
    pub fn parse_oauth_string(s: &str) -> Result<Self, CounterpointError> {
        if s.is_empty() {
            return Ok(Self::empty());
        }
        s.split(' ').map(Scope::try_from).collect()
    }
}

impl FromIterator<Scope> for ScopeSet {
    fn from_iter<I: IntoIterator<Item = Scope>>(iter: I) -> Self {
        Self(iter.into_iter().collect())
    }
}

impl<'a> IntoIterator for &'a ScopeSet {
    type Item = &'a Scope;
    type IntoIter = std::collections::btree_set::Iter<'a, Scope>;
    fn into_iter(self) -> Self::IntoIter {
        self.0.iter()
    }
}

impl TryFrom<Vec<String>> for ScopeSet {
    type Error = CounterpointError;
    fn try_from(items: Vec<String>) -> Result<Self, Self::Error> {
        let mut set = BTreeSet::new();
        let mut previous: Option<Scope> = None;
        for item in items {
            let scope = Scope::try_from(item)?;
            if set.contains(&scope) {
                return Err(CounterpointError::DuplicateScope(scope));
            }
            if previous.as_ref().is_some_and(|p| scope < *p) {
                return Err(CounterpointError::UnsortedScopeSet);
            }
            previous = Some(scope.clone());
            set.insert(scope);
        }
        Ok(Self(set))
    }
}

impl From<ScopeSet> for Vec<String> {
    fn from(set: ScopeSet) -> Vec<String> {
        set.0.into_iter().map(String::from).collect()
    }
}

impl fmt::Debug for ScopeSet {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_set().entries(self.0.iter()).finish()
    }
}

impl JsonSchema for ScopeSet {
    fn schema_name() -> Cow<'static, str> {
        Cow::Borrowed("ScopeSet")
    }
    fn json_schema(generator: &mut SchemaGenerator) -> Schema {
        json_schema!({
            "description": "Scopes, sorted ascending by string, each once.",
            "type": "array",
            "items": generator.subschema_for::<Scope>(),
            "uniqueItems": true,
        })
    }
}
