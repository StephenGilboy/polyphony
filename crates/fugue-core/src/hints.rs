//! The fixed hints a reader sees with a refusal: what to change, in one
//! sentence, never echoing what they wrote (D-118). FUG-0001's advice was
//! that a refusal should tell a reader what to change.

use crate::error::Rule;

/// The hint for `rule`, if a reader can break it.
pub(crate) fn reader_hint(rule: Rule) -> Option<&'static str> {
    Some(match rule {
        Rule::TooLarge => "Send less: the whole message is over the size limit.",
        Rule::TooLong => "Shorten it: it is over the length limit.",
        Rule::Empty => "Write something: it can't be empty.",
        Rule::RefusedCharacter => {
            "Remove control or invisible characters; only line breaks are allowed in the text, and none in a name."
        }
        Rule::RawHtml => {
            "Write 'less than' or put a space after '<', and don't use HTML entities such as '&amp;'."
        }
        Rule::LegacyEntity => "Put a space after '&', or write 'and'.",
        Rule::ScriptLink => {
            "Leave out 'javascript:', 'vbscript:' and 'data:', even in prose (for example write 'data -')."
        }
        Rule::LinkInName => "A name can't hold a web address; leave out the dots and '://'.",
        Rule::ImpersonatesProtectedName => {
            "Choose another name: it looks like the site's, its owner's or 'a reader'."
        }
        Rule::OtherPost => "Send the Response to the Post it is about.",
        Rule::UnknownPrompt => "Name one of this Post's Prompts, or none.",
        Rule::UnknownReaction => "React with useful, more_please or disagree.",
        Rule::UnknownPoll => "Name one of this Post's Polls.",
        Rule::UnknownChoice => "Choose one of the Poll's choices.",
        Rule::InvalidUtf8 | Rule::MalformedJson | Rule::TooDeep => {
            "Send one JSON object with the documented fields."
        }
        Rule::DuplicateKey | Rule::ReservedKey | Rule::UnknownField | Rule::MissingField => {
            "Send exactly the documented fields, each once."
        }
        Rule::WrongType => "Use the documented type and one of the listed words.",
        Rule::InvalidId => "Use the id exactly as the Post gives it.",
        Rule::TooManyProblems => "Fix the problems listed and send it again.",
        _ => return None,
    })
}
