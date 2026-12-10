//! Rubrics, Options, Rankings and Explanations, over text.

use arpeggio_core::{
    Explanation, OptionId, Options, Ranking, RankingError, Rubric, Rule,
    check_options as options_of, check_rubric as rubric_of,
};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::caps::fit;
use crate::envelope::BindingError;

/// A checked Rubric: its canonical form and its Rubric version.
#[derive(Debug, Serialize, JsonSchema)]
pub struct CheckedRubric {
    /// The canonical Rubric; serialised, these are exactly its canonical
    /// bytes, the ones `rubric_version` hashes.
    #[schemars(with = "Rubric")]
    pub rubric: Value,
    /// The base64url (unpadded) SHA-256 of the canonical bytes.
    pub rubric_version: String,
}

fn rubric(text: &str) -> Result<(Rubric, Vec<u8>), BindingError> {
    rubric_of(text)
        .map(|(r, bytes)| (r, bytes.into_vec()))
        .map_err(|p| BindingError::refused("rubric", p))
}

fn options(rubric: &Rubric, text: &str) -> Result<Options, BindingError> {
    options_of(rubric, text).map_err(|p| BindingError::refused("options", p))
}

pub(crate) fn check_rubric(text: &str) -> Result<CheckedRubric, BindingError> {
    fit("check_rubric", &[("rubric", text)])?;
    let (_, canonical) = rubric(text)?;
    // The core's own canonical bytes, read back as a value: a map with its
    // keys in the same (sorted) order, so it serialises to the same bytes.
    let value = serde_json::from_slice(&canonical).map_err(|_| {
        BindingError::refused(
            "rubric",
            vec![RankingError {
                path: "$".to_owned(),
                rule: Rule::MalformedJson,
                sample: None,
            }],
        )
    })?;
    Ok(CheckedRubric {
        rubric: value,
        rubric_version: URL_SAFE_NO_PAD.encode(Sha256::digest(&canonical)),
    })
}

pub(crate) fn check_options(r: &str, o: &str) -> Result<Options, BindingError> {
    fit("check_options", &[("rubric", r), ("options", o)])?;
    options(&rubric(r)?.0, o)
}

pub(crate) fn rank(r: &str, o: &str) -> Result<Ranking, BindingError> {
    fit("rank", &[("rubric", r), ("options", o)])?;
    let (r, _) = rubric(r)?;
    Ok(arpeggio_core::rank(&r, &options(&r, o)?))
}

pub(crate) fn explain(r: &str, o: &str, option: &str) -> Result<Explanation, BindingError> {
    fit(
        "explain",
        &[("rubric", r), ("options", o), ("option", option)],
    )?;
    let (r, _) = rubric(r)?;
    let o = options(&r, o)?;
    let id = OptionId::try_from(option).map_err(|e| BindingError::refused("option", vec![e]))?;
    arpeggio_core::explain(&r, &o, &id).map_err(|e| BindingError::refused("option", vec![e]))
}
