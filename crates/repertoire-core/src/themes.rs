//! Which Themes a caller is shown (D-401): those on the published Lessons
//! they may see, then the config's. Worked out at every call, never stored,
//! so approving a Lesson adds its Themes and withdrawing the last Lesson
//! with one removes it, with nothing to keep in step.

use std::collections::BTreeSet;

use crate::config::{RepertoireConfig, Theme};

/// The known Themes: `used` in the order given (the Worker counts them over
/// the Lessons the caller's `search_scope` names, most used first), then the
/// config's `themes`, then its `security_themes`, each once.
pub fn known_themes(config: &RepertoireConfig, used: &[Theme]) -> Vec<Theme> {
    let mut seen = BTreeSet::new();
    used.iter()
        .chain(config.themes())
        .chain(config.security_themes())
        .filter(|t| seen.insert(*t))
        .cloned()
        .collect()
}
