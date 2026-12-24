//! The Stored triage record (ANT-0002): what Triage decided for one Stored
//! Message, kept as canonical bytes and read back bound to that Message.
//!
//! Triage runs once. Every later step (the notification, the Digest, the
//! Owner's inbox, retention) takes this record, never a Priority the shell
//! hands in and never a re-run of the model (D-93, D-102). The record holds
//! the inputs of [`decide_priority`] and the Decision it gave. The reader
//! checks the inputs strictly, refuses a record for another Message or for
//! facts the Message's sender can't have, then writes the record again from
//! those inputs and refuses it unless the bytes are the same. So a hand edit
//! of the Priority, Tags or reasons is refused, and the Decision itself is
//! never parsed.
//!
//! No model text is kept: an Untriaged result is written with `why` only
//! (its `problems` echo the model's output), and a record that carries
//! problems is refused (ANT-0004). Errors carry a path and a rule, never a
//! sample.

use serde::Serialize;

use crate::error::{ContactError, Problems, Rule, field, index};
use crate::form::canonical;
use crate::hints::HintResult;
use crate::ids::{CategoryId, TagId};
use crate::json::{self, J};
use crate::limits::{MAX_STORED_TRIAGE_BYTES, MAX_SUGGESTED_TAGS, MAX_TAGS};
use crate::message::Sender;
use crate::stored::StoredMessage;
use crate::text::Summary;
use crate::triage::{
    Decision, Facts, FirstTimeCap, PolicyConfig, Standing, SuggestedPriority, Suggestion, Triage,
    UntriagedWhy, decide_priority,
};

/// What Triage decided for one Stored Message: the Message's hash, the
/// Triage result (an Untriaged one without its problems), the Fit hint
/// result, the sender facts, the policy, and the Decision they give.
/// Obtained only from [`store_triage`] or [`read_stored_triage`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StoredTriage {
    decision: Decision,
    facts: Facts,
    hints: HintResult,
    message_hash: String,
    policy: PolicyConfig,
    triage: Triage,
}

impl StoredTriage {
    /// The Triage result. An Untriaged one never carries problems.
    pub fn triage(&self) -> &Triage {
        &self.triage
    }
    /// The Fit hint result Triage used.
    pub fn hints(&self) -> &HintResult {
        &self.hints
    }
    /// The sender facts Triage used.
    pub fn facts(&self) -> Facts {
        self.facts
    }
    /// The policy Triage used.
    pub fn policy(&self) -> PolicyConfig {
        self.policy
    }
    /// The Decision: the Priority in effect, its cap, Tags and reasons.
    pub fn decision(&self) -> &Decision {
        &self.decision
    }
}

/// Whether the facts are ones the sender can have: chat facts for a chat
/// sender only, a standing for a verified sender only.
fn facts_fit(sender: &Sender, facts: Facts) -> bool {
    matches!(
        (sender, facts),
        (Sender::Chat(_), Facts::Chat) | (Sender::Verified(_), Facts::Verified { .. })
    )
}

/// Decides the Priority for a Stored Message and writes the record: the
/// record and its canonical bytes (compact JSON, keys in byte order). An
/// Untriaged result is kept with `why` only. Refused (`other_sender` at
/// `$.facts`) when the facts don't fit the Message's sender.
pub fn store_triage(
    stored: &StoredMessage,
    triage: &Triage,
    hints: &HintResult,
    facts: Facts,
    policy: &PolicyConfig,
) -> Result<(StoredTriage, Vec<u8>), Vec<ContactError>> {
    if !facts_fit(stored.sender(), facts) {
        return Err(vec![ContactError::new("$.facts", Rule::OtherSender)]);
    }
    let triage = match triage {
        Triage::Untriaged { why, .. } => Triage::Untriaged {
            why: *why,
            problems: Vec::new(),
        },
        suggested => suggested.clone(),
    };
    let decision = decide_priority(&triage, hints, facts, policy, stored.message().category());
    let record = StoredTriage {
        decision,
        facts,
        hints: hints.clone(),
        message_hash: stored.message().hash().as_str().to_owned(),
        policy: *policy,
        triage,
    };
    // Every part is a checked value whose serialisation can't fail.
    let bytes = canonical(&record).unwrap_or_default();
    Ok((record, bytes))
}

/// Reads the bytes [`store_triage`] wrote for `stored`, without the
/// Vocabulary: `other_message` for a record of another Message,
/// `other_sender` for facts its sender can't have, `not_canonical` for any
/// bytes `store_triage` wouldn't write from the record's own inputs.
pub fn read_stored_triage(
    bytes: &[u8],
    stored: &StoredMessage,
) -> Result<StoredTriage, Vec<ContactError>> {
    if bytes.len() > MAX_STORED_TRIAGE_BYTES {
        return Err(vec![ContactError::new("$", Rule::TooLarge)]);
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| vec![ContactError::new("$", Rule::MalformedJson)])?;
    let root = json::read(text, MAX_STORED_TRIAGE_BYTES).map_err(quiet)?;
    let mut p = Problems::new();
    let inputs = walk_record(&mut p, &root);
    let (hash, triage, hints, facts, policy) = match inputs {
        Some(inputs) if p.is_empty() => inputs,
        _ => return Err(quiet(p.into_vec())),
    };
    if hash != stored.message().hash().as_str() {
        return Err(vec![ContactError::new(
            "$.message_hash",
            Rule::OtherMessage,
        )]);
    }
    let (record, again) = store_triage(stored, &triage, &hints, facts, &policy)?;
    if again == bytes {
        Ok(record)
    } else {
        Err(vec![ContactError::new("$", Rule::NotCanonical)])
    }
}

/// The problems without their samples.
pub(crate) fn quiet(problems: Vec<ContactError>) -> Vec<ContactError> {
    problems
        .into_iter()
        .map(|e| ContactError::new(e.path, e.rule))
        .collect()
}

type Inputs = (String, Triage, HintResult, Facts, PolicyConfig);

fn walk_record(p: &mut Problems, root: &J) -> Option<Inputs> {
    let obj = json::object(
        p,
        root,
        "$",
        &[
            "decision",
            "facts",
            "hints",
            "message_hash",
            "policy",
            "triage",
        ],
        &[],
    )?;
    // The Decision is recomputed from the inputs and compared as bytes,
    // never parsed.
    let hash = obj
        .get("message_hash")
        .and_then(|v| json::string(p, v, "$.message_hash"))
        .map(str::to_owned);
    let triage = obj.get("triage").and_then(|v| walk_triage(p, v));
    let hints = obj.get("hints").and_then(|v| walk_hints(p, v));
    let facts = obj.get("facts").and_then(|v| walk_facts(p, v));
    let policy = obj.get("policy").and_then(|v| walk_policy(p, v));
    Some((hash?, triage?, hints?, facts?, policy?))
}

fn walk_triage(p: &mut Problems, v: &J) -> Option<Triage> {
    let path = "$.triage";
    let state = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "state").map(|(_, v)| v),
        _ => None,
    };
    match state {
        Some(J::Str(s)) if s == "suggested" => {
            let obj = json::object(p, v, path, &["state", "suggestion"], &[])?;
            let suggestion = obj
                .get("suggestion")
                .and_then(|v| walk_suggestion(p, v, &field(path, "suggestion")))?;
            Some(Triage::Suggested { suggestion })
        }
        Some(J::Str(s)) if s == "untriaged" => {
            let obj = json::object(p, v, path, &["problems", "state", "why"], &[])?;
            // A stored record never carries problems: they echo model text.
            obj.get("problems")
                .and_then(|v| json::array(p, v, &field(path, "problems"), 0));
            let why = obj.get("why").and_then(|v| {
                json::word(
                    p,
                    v,
                    &field(path, "why"),
                    &["not_run", "spam_suggested", "schema_miss"],
                )
            })?;
            let why = match why {
                "spam_suggested" => UntriagedWhy::SpamSuggested,
                "schema_miss" => UntriagedWhy::SchemaMiss,
                _ => UntriagedWhy::NotRun,
            };
            Some(Triage::Untriaged {
                why,
                problems: Vec::new(),
            })
        }
        _ => {
            p.push(ContactError::new(field(path, "state"), Rule::WrongType));
            None
        }
    }
}

fn walk_suggestion(p: &mut Problems, v: &J, path: &str) -> Option<Suggestion> {
    let obj = json::object(
        p,
        v,
        path,
        &["category", "priority", "spam", "summary", "tags"],
        &[],
    )?;
    let category = obj.get("category").and_then(|v| {
        json::parsed(p, v, &field(path, "category"), |s| {
            CategoryId::parse(s).ok_or(Rule::InvalidId)
        })
    });
    let tags = obj
        .get("tags")
        .and_then(|v| tag_list(p, v, &field(path, "tags"), MAX_SUGGESTED_TAGS));
    let priority = obj
        .get("priority")
        .and_then(|v| suggested_priority(p, v, &field(path, "priority")));
    let spam = obj
        .get("spam")
        .and_then(|v| json::boolean(p, v, &field(path, "spam")));
    let summary = obj
        .get("summary")
        .and_then(|v| json::parsed(p, v, &field(path, "summary"), Summary::check));
    Some(Suggestion {
        category: category?,
        tags: tags?,
        priority: priority?,
        spam: spam?,
        summary: summary?,
    })
}

/// Tags as the core writes them: valid ids, sorted, each once.
pub(crate) fn tag_list(p: &mut Problems, v: &J, path: &str, max: usize) -> Option<Vec<TagId>> {
    let items = json::array(p, v, path, max)?;
    let before = p.seen();
    let mut tags: Vec<TagId> = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        let item_path = index(path, i);
        let Some(tag) = json::parsed(p, item, &item_path, |s| {
            TagId::parse(s).ok_or(Rule::InvalidId)
        }) else {
            continue;
        };
        if tags.last().is_some_and(|last| *last >= tag) {
            p.push(ContactError::new(item_path, Rule::DuplicateId));
            continue;
        }
        tags.push(tag);
    }
    (p.seen() == before).then_some(tags)
}

fn suggested_priority(p: &mut Problems, v: &J, path: &str) -> Option<SuggestedPriority> {
    json::parsed(p, v, path, |s| {
        SuggestedPriority::parse(s).ok_or(Rule::WrongType)
    })
}

fn walk_hints(p: &mut Problems, v: &J) -> Option<HintResult> {
    let path = "$.hints";
    let obj = json::object(p, v, path, &["tags"], &["suggest"])?;
    let tags = obj
        .get("tags")
        .and_then(|v| tag_list(p, v, &field(path, "tags"), MAX_TAGS));
    let suggest = match obj.get("suggest") {
        None => Some(None),
        Some(v) => suggested_priority(p, v, &field(path, "suggest")).map(Some),
    };
    Some(HintResult {
        tags: tags?,
        suggest: suggest?,
    })
}

fn walk_facts(p: &mut Problems, v: &J) -> Option<Facts> {
    let path = "$.facts";
    let channel = match v {
        J::Obj(pairs) => pairs.iter().find(|(k, _)| k == "channel").map(|(_, v)| v),
        _ => None,
    };
    match channel {
        Some(J::Str(s)) if s == "chat" => {
            json::object(p, v, path, &["channel"], &[])?;
            Some(Facts::Chat)
        }
        Some(J::Str(s)) if s == "verified" => {
            let obj = json::object(p, v, path, &["channel", "standing"], &[])?;
            let standing = obj.get("standing").and_then(|v| {
                json::word(
                    p,
                    v,
                    &field(path, "standing"),
                    &["first_time", "recognised", "known", "blocked"],
                )
            })?;
            let standing = match standing {
                "recognised" => Standing::Recognised,
                "known" => Standing::Known,
                "blocked" => Standing::Blocked,
                _ => Standing::FirstTime,
            };
            Some(Facts::Verified { standing })
        }
        _ => {
            p.push(ContactError::new(field(path, "channel"), Rule::WrongType));
            None
        }
    }
}

fn walk_policy(p: &mut Problems, v: &J) -> Option<PolicyConfig> {
    let path = "$.policy";
    let obj = json::object(p, v, path, &["first_time_cap"], &[])?;
    let cap = obj
        .get("first_time_cap")
        .and_then(|v| json::word(p, v, &field(path, "first_time_cap"), &["normal", "high"]))?;
    Some(PolicyConfig {
        first_time_cap: if cap == "high" {
            FirstTimeCap::High
        } else {
            FirstTimeCap::Normal
        },
    })
}

#[cfg(test)]
mod tests {
    use super::facts_fit;
    use crate::ids::ChatSession;
    use crate::message::Sender;
    use crate::triage::{Facts, Standing};
    use counterpoint::SubjectId;

    #[test]
    fn facts_fit_their_sender_only() {
        let chat = Sender::Chat(ChatSession::parse(&format!("{}A", "c".repeat(42))).unwrap());
        let verified =
            Sender::Verified(SubjectId::try_from(format!("{}w", "a".repeat(42)).as_str()).unwrap());
        let known = Facts::Verified {
            standing: Standing::Known,
        };
        assert!(facts_fit(&chat, Facts::Chat));
        assert!(!facts_fit(&chat, known));
        assert!(facts_fit(&verified, known));
        assert!(!facts_fit(&verified, Facts::Chat));
    }
}
