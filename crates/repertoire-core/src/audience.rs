//! Who may see a Lesson (D-352), and what each viewer is shown.
//!
//! Visibility is one pure rule over the viewer and the Lesson's Audience.
//! Everything a viewer gets goes through [`view`]: a Lesson the viewer can't
//! see is the same as no Lesson, a Supersede link to a Lesson the viewer
//! can't see is left out, and "superseded by" names only Lessons the viewer
//! can see. Superseded is never stored; it is worked out per viewer.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::Serialize;

use crate::error::Rule;
use crate::ids::{GroupId, LessonId};
use crate::lesson::{ApprovedText, Date, Record, Supersede, WithdrawalReason};

/// Who may see a Lesson.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Audience {
    /// Anyone with `repertoire:read`, the chat included.
    Public,
    /// The members of one Group.
    Group(GroupId),
    /// One person, who joined by Invite.
    Person(GroupId),
    /// The Owner's own Grants only.
    Owner,
}

impl Audience {
    /// Reads `public`, `owner`, `group:G-…` or `person:G-…`.
    pub fn parse(s: &str) -> Result<Self, Rule> {
        match s {
            "public" => Ok(Self::Public),
            "owner" => Ok(Self::Owner),
            _ => {
                if let Some(id) = s.strip_prefix("group:") {
                    GroupId::parse(id).map(Self::Group)
                } else if let Some(id) = s.strip_prefix("person:") {
                    GroupId::parse(id).map(Self::Person)
                } else {
                    Err(Rule::InvalidAudience)
                }
            }
        }
    }
}

impl std::fmt::Display for Audience {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Public => f.write_str("public"),
            Self::Owner => f.write_str("owner"),
            Self::Group(g) => write!(f, "group:{g}"),
            Self::Person(g) => write!(f, "person:{g}"),
        }
    }
}

impl JsonSchema for Audience {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "Audience".into()
    }
    fn json_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
        schemars::json_schema!({
            "type": "string",
            "pattern": "^(public|owner|(group|person):G-[0-9a-hjkmnp-tv-z]{10})$"
        })
    }
}

impl Serialize for Audience {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}

/// Who is asking.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Viewer {
    /// The public chat's Subject: public Lessons only.
    Chat,
    /// A Visitor, with the Groups and person Audiences they joined.
    Visitor {
        /// The Group and person Audience ids this Visitor is a member of.
        groups: BTreeSet<GroupId>,
    },
    /// The Owner, Agent Grants included.
    Owner,
}

/// Whether `viewer` may see a Lesson with `audience`.
pub fn visible(viewer: &Viewer, audience: &Audience) -> bool {
    match (viewer, audience) {
        (Viewer::Owner, _) | (_, Audience::Public) => true,
        (Viewer::Visitor { groups }, Audience::Group(g) | Audience::Person(g)) => {
            groups.contains(g)
        }
        _ => false,
    }
}

/// A published Lesson as one viewer may see it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct PublishedView {
    /// The Lesson's id.
    pub id: LessonId,
    /// The approved text, with Supersede links to Lessons this viewer can't
    /// see (or that aren't in the set given) left out.
    pub text: ApprovedText,
    /// When it was published.
    pub published: Date,
    /// Visible Lessons that supersede this one, and how.
    pub superseded_by: Vec<Supersede>,
}

/// What one viewer may see of a Lesson.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum View {
    /// A published Lesson.
    Published(Box<PublishedView>),
    /// A withdrawn Lesson: its id, the date and the reason, nothing more.
    Withdrawn {
        /// The Lesson's id.
        id: LessonId,
        /// When it was withdrawn.
        withdrawn: Date,
        /// Why.
        reason: WithdrawalReason,
    },
}

/// The view of `record` for `viewer`, or `None` when the viewer can't see
/// it. `related` holds the Lessons that link to or from it (more is
/// harmless); a link target missing from it is treated as hidden.
pub fn view(viewer: &Viewer, record: &Record, related: &[&Record]) -> Option<View> {
    if !visible(viewer, record.audience()) {
        return None;
    }
    match record {
        Record::Withdrawn(w) => Some(View::Withdrawn {
            id: w.id(),
            withdrawn: w.withdrawn(),
            reason: w.reason(),
        }),
        Record::Published(l) => {
            let can_see = |id: LessonId| {
                related
                    .iter()
                    .any(|r| r.id() == id && visible(viewer, r.audience()))
            };
            let mut text = l.text().clone();
            text.supersedes.retain(|s| can_see(s.id));
            let mut superseded_by: Vec<Supersede> = related
                .iter()
                .filter(|r| r.id() != l.id() && visible(viewer, r.audience()))
                .flat_map(|r| {
                    r.supersedes()
                        .iter()
                        .filter(|s| s.id == l.id())
                        .map(|s| Supersede {
                            id: r.id(),
                            kind: s.kind,
                        })
                        .collect::<Vec<_>>()
                })
                .collect();
            superseded_by.sort();
            superseded_by.dedup();
            Some(View::Published(Box::new(PublishedView {
                id: l.id(),
                text,
                published: l.published(),
                superseded_by,
            })))
        }
    }
}

/// The answer to "show me Lesson `id`".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum Lookup {
    /// The Lesson, as this viewer may see it.
    Found(View),
    /// No such Lesson, or one this viewer can't see: the same answer.
    NotFound,
}

/// Looks `id` up among `records` for `viewer`. A hidden Lesson and a
/// missing one give the same [`Lookup::NotFound`].
pub fn lookup(viewer: &Viewer, id: LessonId, records: &[&Record]) -> Lookup {
    records
        .iter()
        .find(|r| r.id() == id)
        .and_then(|r| view(viewer, r, records))
        .map_or(Lookup::NotFound, Lookup::Found)
}

#[cfg(test)]
mod tests {
    use crate::lesson::SupersedeKind;

    #[test]
    fn kinds_order_for_a_stable_superseded_by_list() {
        assert!(SupersedeKind::Replaces < SupersedeKind::Contradicts);
    }
}
