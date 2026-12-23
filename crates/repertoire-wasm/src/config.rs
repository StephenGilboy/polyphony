//! The Owner's Library config: checked by the core, held to the
//! environment (D-349).

use repertoire_core::limits::MAX_USED_THEMES;
use repertoire_core::{Environment, RepertoireConfig, Theme, deployable, known_themes};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::envelope::{BindingError, invalid_wire, stored_invalid, too_large};
use crate::wire::environment;

/// The known Themes (D-401): those in use on the published Lessons the
/// caller may see, most used first, then the config's Themes and security
/// Themes, each once. A Theme named only as a security Theme is listed too,
/// so agents can reuse it; which ones those are isn't said, and the
/// Source labels, hosts and private terms are not in it.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct ThemesAnswer(Vec<Theme>);

/// The core's reader, then the synthetic marker against `env`; the caps
/// are the caller's.
pub(crate) fn read(config: &str, env: Environment) -> Result<RepertoireConfig, BindingError> {
    let checked = repertoire_core::check_config(config.as_bytes())
        .map_err(|problems| BindingError::refused("config", problems))?;
    deployable(&checked, env).map_err(|rule| BindingError::rule("config", rule))?;
    Ok(checked)
}

pub(crate) fn check_config(config: &str, env: &str) -> Result<RepertoireConfig, BindingError> {
    fit("check_config", &[("config", config), ("environment", env)])?;
    read(config, environment(env)?)
}

pub(crate) fn themes(config: &str, used: &str, env: &str) -> Result<ThemesAnswer, BindingError> {
    fit(
        "themes",
        &[("config", config), ("used", used), ("environment", env)],
    )?;
    let config = read(config, environment(env)?)?;
    Ok(ThemesAnswer(known_themes(
        &config,
        &themes_in_use(used, "used")?,
    )))
}

/// Themes in use, as the Worker read them from `lesson_themes`: a JSON array
/// of strings named `argument`, at most [`MAX_USED_THEMES`]. One the core
/// couldn't have written is a tampered row: `StoredInvalid` with its place,
/// nothing from it.
pub(crate) fn themes_in_use(text: &str, argument: &str) -> Result<Vec<Theme>, BindingError> {
    let list: Vec<String> = serde_json::from_str(text).map_err(|_| invalid_wire(argument))?;
    if list.len() > MAX_USED_THEMES {
        return Err(too_large(argument));
    }
    list.iter()
        .enumerate()
        .map(|(i, t)| Theme::check(t).map_err(|_| stored_invalid(argument, i)))
        .collect()
}
