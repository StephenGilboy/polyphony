//! Owner page calls (CAD-0014, D-429): the closed list of what one of the
//! Owner's own pages may ask for, and everything Cadence decides about such a
//! call before it is sent.
//!
//! A page names a call from the list and nothing else: the list says which
//! Tool it is, the one Scope its claims carry, and whether it writes. A call
//! that carries out a Confirmation is made only from Fermata's answer to using
//! one, which gives the Scope and the arguments together.
//!
//! The claims never say who the Owner is, so each way to make a call here asks
//! [`is_owner`] itself, and the Motif asks again. The Grant's name only tells
//! these calls apart: `CallContext::verified` takes any Grant's name, so a
//! Motif decides by the Scope and its own Owner check, never by the Grant.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::Serialize;
use serde_json::{Map, Value};

use crate::calls::{BoundMotifs, CallContext, CallGate, LockdownGate};
use crate::claims::{Issuer, UnixSeconds};
use crate::digest::Sha256Digest;
use crate::error::CounterpointError;
use crate::health::{HealthPolicy, MotifState, SnapshotFreshness, routable, snapshot_use};
use crate::ids::{MotifId, RequestId, Subject, ToolName};
use crate::owner_session::{ConfirmationKind, check_confirmation};
use crate::panels::unique::unique_value;
use crate::policy::{OwnerSubject, is_owner};
use crate::scope::Scope;

/// The most bytes of Fermata's answer to using a Confirmation, as JSON text.
const MAX_USED_ANSWER_BYTES: usize = 256;

/// One call an Owner's page may ask for: a closed list. JSON: its name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum OwnerPageCall {
    /// The Lessons that wait for the Owner's choice.
    LessonsPile,
    /// One of them, in full.
    LessonsOpen,
    /// Keeps the Owner's choice on one. It publishes nothing.
    LessonsChoose,
    /// The choices kept so far.
    LessonsChoices,
    /// Fixes the choices as one list, for a Confirmation.
    LessonsFix,
    /// Carries out the list a used Confirmation names.
    LessonsCarryOut,
    /// How the last confirmed list went.
    LessonsResult,
    /// Finishes a list that a code already confirmed and that was cut off:
    /// the one call that can publish with no Confirmation of its own.
    LessonsContinue,
}

/// What an Owner page call does. It decides, and not the manifest's hints,
/// whether a call that runs out of time may have changed something.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OwnerPageDoes {
    /// It only reads.
    Read,
    /// It changes something.
    Write,
    /// It writes, and answers what a Confirmation of this kind is opened with.
    Opens(ConfirmationKind),
    /// It writes, and needs a used Confirmation of this kind.
    CarriesOut(ConfirmationKind),
}

/// A row of the list: the call's name, its Tool, its one Scope, what it does.
type Row = (&'static str, &'static str, &'static str, OwnerPageDoes);

impl OwnerPageCall {
    /// Every call of the list.
    pub const ALL: [Self; 8] = [
        Self::LessonsPile,
        Self::LessonsOpen,
        Self::LessonsChoose,
        Self::LessonsChoices,
        Self::LessonsFix,
        Self::LessonsCarryOut,
        Self::LessonsResult,
        Self::LessonsContinue,
    ];

    fn row(self) -> Row {
        use OwnerPageDoes::{CarriesOut, Opens, Read, Write};
        const REVIEW: &str = "repertoire:review";
        let list = ConfirmationKind::LessonsReview;
        match self {
            Self::LessonsPile => ("lessons_pile", "repertoire.review_pile", REVIEW, Read),
            Self::LessonsOpen => ("lessons_open", "repertoire.review_open", REVIEW, Read),
            Self::LessonsChoose => ("lessons_choose", "repertoire.review_choose", REVIEW, Write),
            Self::LessonsChoices => ("lessons_choices", "repertoire.review_choices", REVIEW, Read),
            Self::LessonsFix => ("lessons_fix", "repertoire.review_fix", REVIEW, Opens(list)),
            Self::LessonsCarryOut => (
                "lessons_carry_out",
                "repertoire.review_carry_out",
                "repertoire:confirmed",
                CarriesOut(list),
            ),
            Self::LessonsResult => ("lessons_result", "repertoire.review_result", REVIEW, Read),
            Self::LessonsContinue => (
                "lessons_continue",
                "repertoire.review_continue",
                REVIEW,
                Write,
            ),
        }
    }

    /// The call's name, as a page asks for it.
    pub fn name(self) -> &'static str {
        self.row().0
    }

    /// The one Tool it calls.
    pub fn tool(self) -> Result<ToolName, CounterpointError> {
        ToolName::try_from(self.row().1)
    }

    /// The one Scope its claims carry.
    pub fn scope(self) -> Result<Scope, CounterpointError> {
        Scope::try_from(self.row().2)
    }

    /// What it does.
    pub fn does(self) -> OwnerPageDoes {
        self.row().3
    }

    /// Whether it may change something, so that one cut off may have left a
    /// change behind.
    pub fn writes(self) -> bool {
        self.does() != OwnerPageDoes::Read
    }

    /// The call that carries out a Confirmation of `kind`.
    pub fn carrying_out(kind: ConfirmationKind) -> Self {
        match kind {
            ConfirmationKind::LessonsReview => Self::LessonsCarryOut,
        }
    }

    /// What Cadence's shell reads of it.
    pub fn facts(self) -> Result<OwnerPageCallFacts, CounterpointError> {
        let tool = self.tool()?;
        let (opens, carries_out) = match self.does() {
            OwnerPageDoes::Opens(kind) => (Some(kind), None),
            OwnerPageDoes::CarriesOut(kind) => (None, Some(kind)),
            OwnerPageDoes::Read | OwnerPageDoes::Write => (None, None),
        };
        Ok(OwnerPageCallFacts {
            call: self,
            motif: tool.motif().clone(),
            tool,
            writes: self.writes(),
            opens,
            carries_out,
        })
    }
}

impl TryFrom<&str> for OwnerPageCall {
    type Error = CounterpointError;

    /// A call by its name; any other name is refused.
    fn try_from(name: &str) -> Result<Self, Self::Error> {
        Self::ALL
            .into_iter()
            .find(|call| call.name() == name)
            .ok_or_else(|| CounterpointError::invalid_name("OwnerPageCall", name))
    }
}

/// What the list says of one Owner page call.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, JsonSchema)]
pub struct OwnerPageCallFacts {
    /// The call.
    pub call: OwnerPageCall,
    /// The Motif it goes to.
    pub motif: MotifId,
    /// The Tool it calls.
    pub tool: ToolName,
    /// Whether it may change something.
    pub writes: bool,
    /// The kind of Confirmation its answer opens, if any.
    pub opens: Option<ConfirmationKind>,
    /// The kind of Confirmation it needs used, if any.
    pub carries_out: Option<ConfirmationKind>,
}

/// The call that a used Confirmation stands for, made whole from Fermata's one
/// answer: its context and its arguments can't come from two.
#[derive(Clone, Debug)]
pub struct ConfirmedCall {
    /// The call its kind names.
    pub call: OwnerPageCall,
    /// The context, with that call's Scope alone.
    pub context: CallContext,
    /// The arguments to send, as JSON text: the confirmed digest and nothing
    /// else.
    pub arguments: String,
}

impl CallContext {
    /// The call context of an Owner page call: `subject`, the one the browser's
    /// Owner session stands for, on the Grant
    /// [`OWNER_PAGE_GRANT`](crate::OWNER_PAGE_GRANT), with that call's Scope
    /// alone (D-429).
    ///
    /// Refused (`ScopesNotGrantable`) unless `subject` is the configured
    /// `owner`: a Visitor's, the chat Subject, and everyone when no Owner is
    /// configured. Refused too for a call that needs a used Confirmation,
    /// which only [`CallContext::carry_out`] makes.
    pub fn owner_page(
        issuer: Issuer,
        subject: &Subject,
        owner: Option<&OwnerSubject>,
        call: OwnerPageCall,
        request: RequestId,
    ) -> Result<Self, CounterpointError> {
        if matches!(call.does(), OwnerPageDoes::CarriesOut(_)) {
            return Err(CounterpointError::ScopesNotGrantable(call.scope()?));
        }
        Self::for_owner(issuer, subject, owner, call, request)
    }

    /// The call that carries out a used Confirmation: `answer` is the JSON text
    /// of what Fermata answered to using it, exactly
    /// `{"ok":true,"kind":...,"digest":...}`. Its kind names the call and its
    /// digest is the one argument, so nothing else can be paired with the
    /// Scope this carries.
    ///
    /// Refused unless `subject` is the configured `owner`, as
    /// [`CallContext::owner_page`] is, and for any other answer, a refusal
    /// included (`InvalidConfirmation`, or the kind's `InvalidName`).
    pub fn carry_out(
        issuer: Issuer,
        subject: &Subject,
        owner: Option<&OwnerSubject>,
        answer: &str,
        request: RequestId,
    ) -> Result<ConfirmedCall, CounterpointError> {
        // The Owner first, so no one else learns how their answer was read.
        if !is_owner(subject, owner) {
            let call = OwnerPageCall::LessonsCarryOut;
            return Err(CounterpointError::ScopesNotGrantable(call.scope()?));
        }
        let (kind, digest) = used_confirmation(answer)?;
        let call = OwnerPageCall::carrying_out(kind);
        Ok(ConfirmedCall {
            call,
            context: Self::for_owner(issuer, subject, owner, call, request)?,
            arguments: serde_json::json!({ "digest": digest }).to_string(),
        })
    }
}

/// The kind and the digest in Fermata's answer to using a Confirmation.
fn used_confirmation(answer: &str) -> Result<(ConfirmationKind, Sha256Digest), CounterpointError> {
    const WHY: CounterpointError =
        CounterpointError::InvalidConfirmation("the answer is not that of a used one");
    if answer.len() > MAX_USED_ANSWER_BYTES {
        return Err(WHY);
    }
    let answer = object(answer).ok_or(WHY)?;
    let text = |name| answer.get(name).and_then(Value::as_str).ok_or(WHY);
    if answer.len() != 3 || answer.get("ok") != Some(&Value::Bool(true)) {
        return Err(WHY);
    }
    let digest = Sha256Digest::try_from(text("digest")?).map_err(|_| WHY)?;
    Ok((ConfirmationKind::try_from(text("kind")?)?, digest))
}

/// `text` as one JSON object with no repeated key anywhere in it.
fn object(text: &str) -> Option<Map<String, Value>> {
    let mut json = serde_json::Deserializer::from_str(text);
    let value = unique_value(&mut json).ok()?;
    json.end().ok()?;
    match value {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

/// What a Motif answered when it was asked to fix a list for a Confirmation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum ConfirmationWanted {
    /// The list is fixed: open a Confirmation with exactly these, which
    /// [`check_confirmation`] takes.
    Fixed {
        /// The digest of the list.
        digest: Sha256Digest,
        /// The kind's counts.
        counts: BTreeMap<String, u32>,
    },
    /// The Motif couldn't fix it, and says why in the same text. No
    /// Confirmation is opened.
    NotFixed,
}

/// Reads `text`, the text a Motif answered to a call that opens a Confirmation
/// of `kind`: a JSON object with one member, either
/// `{"fixed":{"digest":...,"counts":{...}}}` or `{"not_fixed":{...}}`.
/// The caller bounds the text's length first, as for any Motif answer.
///
/// A fixed one must also pass [`check_confirmation`], the check Fermata makes:
/// a list it would refuse is an error here, before Fermata is asked, and never
/// looks like a session that ended.
///
/// ```
/// use counterpoint::{ConfirmationWanted, Sha256Digest, confirmation_wanted};
///
/// let list = Sha256Digest::of(b"the list");
/// let fixed = |publish: u32| format!(
///     r#"{{"fixed":{{"digest":"{list}","counts":{{"publish":{publish},"for_everyone":0,"turn_down":0}}}}}}"#
/// );
/// assert!(confirmation_wanted("lessons_review", &fixed(3)).is_ok());
/// assert!(confirmation_wanted("lessons_review", &fixed(0)).is_err());
/// assert_eq!(
///     confirmation_wanted("lessons_review", r#"{"not_fixed":{"why":"changed"}}"#),
///     Ok(ConfirmationWanted::NotFixed)
/// );
/// ```
pub fn confirmation_wanted(
    kind: &str,
    text: &str,
) -> Result<ConfirmationWanted, CounterpointError> {
    const WHY: CounterpointError =
        CounterpointError::InvalidConfirmation("the answer is neither fixed nor not fixed");
    ConfirmationKind::try_from(kind)?;
    let answer = object(text).ok_or(WHY)?;
    if answer.len() != 1 {
        return Err(WHY);
    }
    if answer.get("not_fixed").is_some_and(Value::is_object) {
        return Ok(ConfirmationWanted::NotFixed);
    }
    let fixed = answer
        .get("fixed")
        .and_then(Value::as_object)
        .filter(|fixed| fixed.len() == 2)
        .ok_or(WHY)?;
    let digest = fixed.get("digest").and_then(Value::as_str).ok_or(WHY)?;
    let counts = fixed.get("counts").ok_or(WHY)?;
    check_confirmation(kind, digest, &counts.to_string())?;
    Ok(ConfirmationWanted::Fixed {
        digest: Sha256Digest::try_from(digest)?,
        counts: serde_json::from_value(counts.clone()).map_err(|_| WHY)?,
    })
}

/// Whether an Owner page call could be made now, or why not. It tells the
/// Motif's state, so it is for a page whose Owner session is known good.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CouldCall {
    /// It could.
    Yes,
    /// Lockdown is on.
    LockedDown,
    /// There is no usable registry snapshot, the Motif isn't known, or its
    /// manifest doesn't list the Tool under the list's own Scope.
    Unavailable,
    /// The Owner turned the Motif off.
    Disabled,
    /// The Motif is Offline, or this isolate's breaker for it is open.
    Offline,
}

impl BoundMotifs {
    /// Whether `call` could be made now: Lockdown, the snapshot, the manifest's
    /// Tool and Scope, then the Motif's state and breaker. It says `Yes`
    /// exactly when [`BoundMotifs::check_call`] would allow the call, and gives
    /// no claims, so it can be asked before a Confirmation is used up.
    pub fn could_call(
        &self,
        gate: &CallGate<'_>,
        call: OwnerPageCall,
        now: UnixSeconds,
        p: &HealthPolicy,
    ) -> CouldCall {
        if gate.lockdown == LockdownGate::LockedDown {
            return CouldCall::LockedDown;
        }
        let Some((registry, read_at)) = gate.snapshot else {
            return CouldCall::Unavailable;
        };
        let (Ok(tool), Ok(scope)) = (call.tool(), call.scope()) else {
            return CouldCall::Unavailable;
        };
        let listed = self
            .route(&tool)
            .is_ok_and(|(_, spec)| *spec.required_scope() == scope);
        let usable = snapshot_use(Some(read_at), None, now, p).freshness;
        if !listed || usable == SnapshotFreshness::Unusable {
            return CouldCall::Unavailable;
        }
        match registry.motif(tool.motif()).map(|h| h.state()) {
            None => CouldCall::Unavailable,
            Some(MotifState::Disabled) => CouldCall::Disabled,
            Some(state)
                if routable(state)
                    && gate
                        .breakers
                        .allows(tool.motif(), now, registry.version(), p) =>
            {
                CouldCall::Yes
            }
            Some(_) => CouldCall::Offline,
        }
    }
}
