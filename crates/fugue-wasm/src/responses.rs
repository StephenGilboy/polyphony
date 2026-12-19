//! Readers' Responses: the sender from the call, the core's check, the keys
//! every stored row uses, and the limits on how much a sender may send.

use counterpoint::SubjectId;
use fugue_core::{
    ChatSession, Confirmation, DuplicateKey, FugueConfig, IpHash, IpKey, LimitAnswer,
    PENDING_DISPOSITION, Response, Sender, SenderCounts, SenderKey, SenderKind, check_response,
    check_response_limits, check_tally_limits, duplicate_key, ip_key, sender_key,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::config::Config;
use crate::envelope::{BindingError, answer, shape, whole, wire};
use crate::keys::Keys;
use crate::publishing::{Index, listed_post, word};
use crate::wire_limits::fit;

/// Who made the call, as the shell has it: the Subject, and for the chat
/// Subject the hashed chat session and IP.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SenderWire {
    /// The call's Subject.
    pub subject: String,
    /// The hashed chat session, for the chat Subject only.
    #[serde(default)]
    pub session: Option<String>,
    /// Overture's hashed IP, for the chat Subject only.
    #[serde(default)]
    pub ip: Option<String>,
}

/// Who sent a Response, and how the shell knows a person confirmed it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CallWire {
    /// Who.
    pub sender: SenderWire,
    /// How it was confirmed: `person_confirmed`, `chat_send_card` or
    /// `unconfirmed`.
    pub confirmation: String,
}

/// The counts `check_response_limits` reads, by sender key and IP key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CountsWire {
    /// This sender's Responses to this Post in the last hour.
    pub post_hour: u64,
    /// ... in the last day.
    pub post_day: u64,
    /// This sender's Responses to any Post in the last hour.
    pub all_hour: u64,
    /// ... in the last day.
    pub all_day: u64,
    /// The hashed IP's Responses in the last hour (chat senders only).
    #[serde(default)]
    pub ip_hour: Option<u64>,
    /// ... in the last day (chat senders only).
    #[serde(default)]
    pub ip_day: Option<u64>,
}

/// A Response the core accepted, with the keys its rows are stored under.
#[derive(Debug, Serialize, JsonSchema)]
pub struct AcceptedResponse {
    /// The checked Response.
    pub response: Response,
    /// Its duplicate key.
    pub duplicate_key: DuplicateKey,
    /// The sender's key.
    pub sender_key: SenderKey,
    /// The hashed IP's key, for a chat sender.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ip_key: Option<IpKey>,
}

/// Who made a call, as every `fugue:respond` Tool keys its rows: the
/// sender's key, and which side of a tally it counts on.
#[derive(Debug, Serialize, JsonSchema)]
pub struct CallSender {
    /// The one key for every stored row about this sender.
    pub sender_key: SenderKey,
    /// Verified or chat.
    pub kind: SenderKind,
}

pub(crate) fn sender(
    w: &SenderWire,
    path: &str,
    config: &FugueConfig,
) -> Result<Sender, BindingError> {
    let subject =
        SubjectId::try_from(w.subject.as_str()).map_err(|_| shape(format!("{path}.subject")))?;
    let session = w
        .session
        .as_deref()
        .map(|s| ChatSession::try_from(s).map_err(|_| shape(format!("{path}.session"))))
        .transpose()?;
    let ip =
        w.ip.as_deref()
            .map(|s| IpHash::try_from(s).map_err(|_| shape(format!("{path}.ip"))))
            .transpose()?;
    Ok(Sender::from_call(&subject, session, ip, config.readers())?)
}

/// The sender of a call, from the call's Subject (and, for the chat Subject,
/// its hashed chat session and IP). The chat Subject without both is the
/// core's `sender_mismatch` refusal (FUG-0005).
#[wasm_bindgen]
pub fn call_sender(sender_wire: &str, config: &Config) -> String {
    answer((|| -> Result<CallSender, BindingError> {
        fit("call_sender", "sender_wire", sender_wire)?;
        let config = config.get()?;
        let s: SenderWire = wire(sender_wire, "sender_wire")?;
        let s = sender(&s, "sender_wire", config)?;
        Ok(CallSender {
            sender_key: sender_key(&s),
            kind: s.kind(),
        })
    })())
}

/// The `disposition` a Response is stored with before moderation decides
/// one (FUG-0005, the core's `PENDING_DISPOSITION`).
#[wasm_bindgen]
pub fn pending_disposition() -> String {
    answer(Ok::<_, BindingError>(PENDING_DISPOSITION))
}

/// Checks the Response `text` to the Post listed under `slug`, sent as
/// `call` says, and gives the keys its rows are stored under.
#[wasm_bindgen]
pub fn accept_response(
    index: &Index,
    slug: &str,
    post_text: &str,
    text: &str,
    call: &str,
    keys: &Keys,
    config: &Config,
) -> String {
    answer((|| -> Result<AcceptedResponse, BindingError> {
        fit("accept_response", "text", text)?;
        fit("accept_response", "call", call)?;
        let post = listed_post("accept_response", index, slug, post_text, "post_text")?;
        let config = config.get()?;
        let keys = keys.get()?;
        let call: CallWire = wire(call, "call")?;
        let confirmation = word(
            &[
                Confirmation::PersonConfirmed,
                Confirmation::ChatSendCard,
                Confirmation::Unconfirmed,
            ],
            &call.confirmation,
            "call.confirmation",
        )?;
        let sender = sender(&call.sender, "call.sender", config)?;
        let response = check_response(text.as_bytes(), &post, &sender, confirmation, config)?;
        Ok(AcceptedResponse {
            duplicate_key: duplicate_key(&sender, response.text(), &keys.duplicate),
            sender_key: sender_key(&sender),
            ip_key: match &sender {
                Sender::Chat { ip, .. } => Some(ip_key(ip)),
                Sender::Verified(_) => None,
            },
            response,
        })
    })())
}

/// Whether the sender may send another Response, from the counts.
#[wasm_bindgen]
pub fn response_limits(
    sender_wire: &str,
    counts: &str,
    stored_today: f64,
    config: &Config,
) -> String {
    answer((|| -> Result<LimitAnswer, BindingError> {
        fit("response_limits", "sender_wire", sender_wire)?;
        fit("response_limits", "counts", counts)?;
        let config = config.get()?;
        let s: SenderWire = wire(sender_wire, "sender_wire")?;
        let s = sender(&s, "sender_wire", config)?;
        let c: CountsWire = wire(counts, "counts")?;
        let counts = SenderCounts {
            post_hour: c.post_hour,
            post_day: c.post_day,
            all_hour: c.all_hour,
            all_day: c.all_day,
            ip_hour: c.ip_hour,
            ip_day: c.ip_day,
        };
        let stored_today = whole(stored_today, "stored_today")?;
        Ok(check_response_limits(&s, &counts, stored_today, config)?)
    })())
}

/// The fixed wording a reader sees for a limit answer (`slow_down` or
/// `full`), or null for `allowed`. The same words whichever limit was
/// reached (D-113, FUG-0005).
#[wasm_bindgen]
pub fn limit_message(answer_word: &str) -> String {
    answer((|| -> Result<Option<&'static str>, BindingError> {
        fit("limit_message", "answer_word", answer_word)?;
        let a = word(
            &[
                LimitAnswer::Allowed,
                LimitAnswer::SlowDown,
                LimitAnswer::Full,
            ],
            answer_word,
            "answer_word",
        )?;
        Ok(a.message())
    })())
}

/// Whether the sender may react or vote again, from the counts.
#[wasm_bindgen]
pub fn tally_limits(
    sender_wire: &str,
    hour_count: f64,
    ip_hour: Option<f64>,
    config: &Config,
) -> String {
    answer((|| -> Result<LimitAnswer, BindingError> {
        fit("tally_limits", "sender_wire", sender_wire)?;
        let config = config.get()?;
        let s: SenderWire = wire(sender_wire, "sender_wire")?;
        let s = sender(&s, "sender_wire", config)?;
        let hour = whole(hour_count, "hour_count")?;
        let ip = ip_hour.map(|n| whole(n, "ip_hour")).transpose()?;
        Ok(check_tally_limits(&s, hour, ip, config)?)
    })())
}
