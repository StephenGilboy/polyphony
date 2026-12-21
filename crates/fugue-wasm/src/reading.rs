//! What readers get: the public answers, each built by the core with the
//! public frame, and featuring.

use fugue_core::{
    Acknowledgement, FeaturedList, FeaturedResponse, LatestPage, NotFound, PollId, PostAnswers,
    PublicAnswer, PublicNote, PublicPost, Rule, acknowledgement as core_acknowledgement,
    feature as core_feature, featured, latest_empty as core_latest_empty,
    not_found as core_not_found, public_note as core_public_note, public_post as core_public_post,
    reaction_tallies, served_poll_tallies,
};
use schemars::JsonSchema;
use serde::Deserialize;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, shape, wire};
use crate::publishing::{Index, listed_post};
use crate::wire::{StrictMap, TallyCountsWire};
use crate::wire_limits::{fit, items};

/// What `public_post` shows beside a Post.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AnswersWire {
    /// Each Poll's counts, by Poll id.
    pub polls: StrictMap<TallyCountsWire>,
    /// The Reactions' counts.
    pub reactions: TallyCountsWire,
    /// The featured Responses' stored rows, each as its stored text, in the
    /// order the shell stores them; each is checked again by `feature`.
    pub featured: Vec<String>,
}

/// The stored rows `featured_list` features: each one's stored text.
pub type FeaturedRowsWire = Vec<String>;

fn feature_all(
    rows: &[String],
    entry: &str,
    path: &str,
    config: &fugue_core::FugueConfig,
) -> Result<Vec<FeaturedResponse>, BindingError> {
    items(entry, path, rows.len())?;
    rows.iter()
        .map(|r| core_feature(r.as_bytes(), config).map_err(BindingError::from))
        .collect()
}

/// The public answer for the Post listed under `slug`, with its tallies and
/// featured Responses. Over the featured-row ceiling it is `TooLarge` and
/// there is no answer.
#[wasm_bindgen]
pub fn public_post(
    index: &Index,
    slug: &str,
    post_text: &str,
    answers: &str,
    config: &Config,
) -> String {
    answer(post_answer(index, slug, post_text, answers, config))
}

fn post_answer(
    index: &Index,
    slug: &str,
    post_text: &str,
    answers: &str,
    config: &Config,
) -> Result<PublicAnswer<PublicPost>, BindingError> {
    fit("public_post", "answers", answers)?;
    let post = listed_post("public_post", index, slug, post_text, "post_text")?;
    let config = config.get()?;
    let a: AnswersWire = wire(answers, "answers")?;
    let featured = feature_all(&a.featured, "public_post", "answers.featured", config)?;
    let mut polls = std::collections::BTreeMap::new();
    for (id, counts) in &a.polls.0 {
        let poll = PollId::try_from(id.as_str()).map_err(|_| shape("answers.polls"))?;
        // Votes for a Poll or choice an earlier revision had are left out
        // (FU-366).
        match served_poll_tallies(&post, poll.as_str(), &counts.verified.0, &counts.web.0) {
            Ok(t) => {
                polls.insert(poll, t);
            }
            Err(e) if e.rule == Rule::UnknownPoll => {}
            Err(e) => return Err(e.into()),
        }
    }
    let reactions = reaction_tallies(&a.reactions.verified.0, &a.reactions.web.0)?;
    let answers = PostAnswers {
        polls,
        reactions,
        featured,
    };
    Ok(core_public_post(&post, &answers, config.frame()))
}

/// The public answer for a Note.
#[wasm_bindgen]
pub fn public_note(text: &str, config: &Config) -> String {
    answer((|| -> Result<PublicAnswer<PublicNote>, BindingError> {
        fit("public_note", "text", text)?;
        let config = config.get()?;
        let note = fugue_core::check_note(text.as_bytes(), config)?;
        Ok(core_public_note(&note, config.frame()))
    })())
}

/// The public answer for nothing published here.
#[wasm_bindgen]
pub fn not_found(config: &Config) -> String {
    answer(
        config
            .get()
            .map(|c| -> PublicAnswer<NotFound> { core_not_found(c.frame()) }),
    )
}

/// The latest page before anything was ever published: no items, no cursor (FUG-0011).
#[wasm_bindgen]
pub fn latest_empty(config: &Config) -> String {
    answer(
        config
            .get()
            .map(|c| -> PublicAnswer<LatestPage> { core_latest_empty(c.frame()) }),
    )
}

/// The public answer for a Response received.
#[wasm_bindgen]
pub fn acknowledgement(config: &Config) -> String {
    answer(
        config
            .get()
            .map(|c| -> PublicAnswer<Acknowledgement> { core_acknowledgement(c.frame()) }),
    )
}

/// The public list of featured Responses, each row featured again by the
/// core. Over the featured-row ceiling it is `TooLarge` and there is no list.
#[wasm_bindgen]
pub fn featured_list(rows: &str, config: &Config) -> String {
    answer((|| -> Result<PublicAnswer<FeaturedList>, BindingError> {
        fit("featured_list", "rows", rows)?;
        let config = config.get()?;
        let rows: FeaturedRowsWire = wire(rows, "rows")?;
        let list = feature_all(&rows, "featured_list", "rows", config)?;
        Ok(featured(&list, config.frame()))
    })())
}

/// A stored Response row's featured form, or why it can't be featured.
#[wasm_bindgen]
pub fn feature(row: &str, config: &Config) -> String {
    answer((|| -> Result<FeaturedResponse, BindingError> {
        fit("feature", "row", row)?;
        Ok(core_feature(row.as_bytes(), config.get()?)?)
    })())
}
