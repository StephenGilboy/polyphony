//! Reactions and Votes: the core's checks, the change one makes, and the
//! two tallies (verified and web) from the shell's counts.

use fugue_core::{
    Change, ChoiceId, PollId, Reaction, Tallies, Vote, check_reaction, check_vote,
    reaction_tallies as core_reaction_tallies, set,
};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, shape, wire};
use crate::publishing::{Index, listed_post};
use crate::wire::TallyCountsWire;
use crate::wire_limits::fit;

/// The change a Reaction `text` makes, given the sender's stored one
/// (`previous`, as stored), each checked by the core.
#[wasm_bindgen]
pub fn reaction_change(previous: Option<String>, text: &str) -> String {
    answer((|| -> Result<Change<Reaction>, BindingError> {
        fit("reaction_change", "text", text)?;
        let previous = previous
            .as_deref()
            .map(|p| -> Result<Reaction, BindingError> {
                fit("reaction_change", "previous", p)?;
                Ok(check_reaction(p.as_bytes())?)
            })
            .transpose()?;
        Ok(set(previous, check_reaction(text.as_bytes())?))
    })())
}

/// The change a Vote `text` on the Post listed under `slug` makes, given
/// the sender's stored one.
#[wasm_bindgen]
pub fn vote_change(
    index: &Index,
    slug: &str,
    post_text: &str,
    previous: Option<String>,
    text: &str,
) -> String {
    answer((|| -> Result<Change<Vote>, BindingError> {
        fit("vote_change", "text", text)?;
        let post = listed_post("vote_change", index, slug, post_text, "post_text")?;
        let previous = previous
            .as_deref()
            .map(|p| -> Result<Vote, BindingError> {
                fit("vote_change", "previous", p)?;
                Ok(check_vote(p.as_bytes(), &post)?)
            })
            .transpose()?;
        Ok(set(previous, check_vote(text.as_bytes(), &post)?))
    })())
}

/// The Reaction tallies from the shell's counts.
#[wasm_bindgen]
pub fn reaction_tallies(counts: &str) -> String {
    answer((|| -> Result<Tallies<Reaction>, BindingError> {
        fit("reaction_tallies", "counts", counts)?;
        let c: TallyCountsWire = wire(counts, "counts")?;
        Ok(core_reaction_tallies(&c.verified.0, &c.web.0)?)
    })())
}

/// A Poll's tallies, for the Post listed under `slug`, from the shell's
/// counts; counts for a choice the served revision lacks are left out.
#[wasm_bindgen]
pub fn poll_tallies(
    index: &Index,
    slug: &str,
    post_text: &str,
    poll: &str,
    counts: &str,
) -> String {
    answer((|| -> Result<Tallies<ChoiceId>, BindingError> {
        fit("poll_tallies", "poll", poll)?;
        fit("poll_tallies", "counts", counts)?;
        let post = listed_post("poll_tallies", index, slug, post_text, "post_text")?;
        let poll = PollId::try_from(poll).map_err(|_| shape("poll"))?;
        let c: TallyCountsWire = wire(counts, "counts")?;
        // Counts for a choice this revision no longer offers are left out
        // (FU-366); a Poll it doesn't have is still `unknown_poll`.
        Ok(fugue_core::served_poll_tallies(
            &post,
            poll.as_str(),
            &c.verified.0,
            &c.web.0,
        )?)
    })())
}
