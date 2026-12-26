//! Reading a Release file's tree while keeping the place: each step down
//! knows where it is, so a refusal can say where the broken rule is.

use super::json::Json;
use super::{ReleaseFieldProblem, ReleaseRefusal};
use crate::error::CounterpointError;
use crate::refused::is_refused;

/// A place in the file, such as `$.scopes[2].effect`. Built only of field
/// names this crate knows and positions from 0, never of the file's text.
#[derive(Debug, Clone)]
pub(super) struct Spot(String);

impl Spot {
    /// The whole file.
    pub(super) fn root() -> Self {
        Self("$".to_owned())
    }

    /// The field `name` of the object here.
    pub(super) fn field(&self, name: &'static str) -> Self {
        Self(format!("{}.{name}", self.0))
    }

    /// The item at `index` of the list here.
    pub(super) fn item(&self, index: usize) -> Self {
        Self(format!("{}[{index}]", self.0))
    }

    /// The refusal of the value here.
    pub(super) fn refuse(&self, why: ReleaseRefusal) -> CounterpointError {
        CounterpointError::InvalidRelease {
            at: self.0.clone(),
            why,
        }
    }

    /// The refusal of a field's name in the object here.
    pub(super) fn refuse_field(&self, field: &str, why: ReleaseFieldProblem) -> CounterpointError {
        CounterpointError::release_field(&self.0, field, why)
    }

    /// The manifest's own judge refused what is here.
    pub(super) fn refuse_manifest(&self, reason: &dyn std::fmt::Display) -> CounterpointError {
        CounterpointError::release_manifest(&self.0, reason.to_string())
    }

    /// The members of the object here, unchecked.
    pub(super) fn members<'a>(
        &self,
        value: &'a Json,
    ) -> Result<&'a [(String, Json)], CounterpointError> {
        match value {
            Json::Object(members) => Ok(members),
            _ => Err(self.refuse(ReleaseRefusal::NotAnObject)),
        }
    }

    /// The object here: no field outside `required` and `optional`, none
    /// twice (the first such, in the file's order), then none of `required`
    /// missing, in that order.
    pub(super) fn object<'a>(
        &self,
        value: &'a Json,
        required: &[&'static str],
        optional: &[&'static str],
    ) -> Result<Object<'a>, CounterpointError> {
        let members = self.members(value)?;
        for (i, (key, _)) in members.iter().enumerate() {
            let key = key.as_str();
            if !required.contains(&key) && !optional.contains(&key) {
                return Err(self.refuse_field(key, ReleaseFieldProblem::Unknown));
            }
            // At most one of each known field gets this far, so this is short.
            if members.iter().take(i).any(|(earlier, _)| earlier == key) {
                return Err(self.refuse_field(key, ReleaseFieldProblem::Repeated));
            }
        }
        let object = Object {
            at: self.clone(),
            members,
        };
        for name in required {
            object.required(name)?;
        }
        Ok(object)
    }

    /// The list here.
    pub(super) fn list<'a>(&self, value: &'a Json) -> Result<&'a [Json], CounterpointError> {
        match value {
            Json::List(items) => Ok(items),
            _ => Err(self.refuse(ReleaseRefusal::NotAList)),
        }
    }

    /// The list here, at most `most` items, each read by `one`, its `key`
    /// above the one before it.
    pub(super) fn ascending<T, K: Ord>(
        &self,
        value: &Json,
        most: usize,
        one: impl Fn(&Json, &Spot) -> Result<T, CounterpointError>,
        key: impl Fn(&T) -> K,
    ) -> Result<Vec<T>, CounterpointError> {
        let items = self.list(value)?;
        if items.len() > most {
            return Err(self.refuse(ReleaseRefusal::TooMany));
        }
        let mut read: Vec<T> = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let at = self.item(i);
            let item = one(item, &at)?;
            if read.last().is_some_and(|last| key(last) >= key(&item)) {
                return Err(at.refuse(ReleaseRefusal::OutOfOrder));
            }
            read.push(item);
        }
        Ok(read)
    }

    /// The text here.
    pub(super) fn text<'a>(&self, value: &'a Json) -> Result<&'a str, CounterpointError> {
        match value {
            Json::Text(text) => Ok(text),
            _ => Err(self.refuse(ReleaseRefusal::NotText)),
        }
    }

    /// The author's text here, for a person to read: 1 to `most` characters
    /// on one line, no space at either end, no refused character.
    pub(super) fn line<'a>(
        &self,
        value: &'a Json,
        most: usize,
    ) -> Result<&'a str, CounterpointError> {
        let text = self.text(value)?;
        let why = if text.is_empty() {
            ReleaseRefusal::Empty
        } else if text.chars().count() > most {
            ReleaseRefusal::TooLong
        } else if text.chars().any(is_refused) {
            ReleaseRefusal::RefusedCharacter
        } else if text.trim() != text {
            ReleaseRefusal::SpaceAtAnEdge
        } else {
            return Ok(text);
        };
        Err(self.refuse(why))
    }
}

/// An object whose field names are checked.
pub(super) struct Object<'a> {
    at: Spot,
    members: &'a [(String, Json)],
}

impl<'a> Object<'a> {
    /// The field `name` and its place, if it is there.
    pub(super) fn optional(&self, name: &'static str) -> Option<(&'a Json, Spot)> {
        self.members
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| (value, self.at.field(name)))
    }

    /// The field `name` and its place, refused as missing if it isn't there.
    pub(super) fn required(
        &self,
        name: &'static str,
    ) -> Result<(&'a Json, Spot), CounterpointError> {
        self.optional(name)
            .ok_or_else(|| self.at.field(name).refuse(ReleaseRefusal::Missing))
    }
}
