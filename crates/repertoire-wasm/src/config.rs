//! The Owner's Library config: checked by the core, held to the
//! environment (D-349).

use repertoire_core::{Environment, RepertoireConfig, Theme, deployable};
use schemars::JsonSchema;
use serde::Serialize;

use crate::caps::fit;
use crate::envelope::BindingError;
use crate::wire::environment;

/// The configured Theme vocabulary, in the config's order: a list of
/// Themes. The security Themes, Source labels, hosts and private terms are
/// not in it.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(transparent)]
pub struct ThemesAnswer(Vec<Theme>);

/// Every cap first, in argument order; then the environment, then the
/// core's reader, then the synthetic marker against the environment.
fn checked(entry: &str, config: &str, env: &str) -> Result<RepertoireConfig, BindingError> {
    fit(entry, &[("config", config), ("environment", env)])?;
    read(config, environment(env)?)
}

/// The core's reader, then the synthetic marker against `env`; the caps
/// are the caller's.
pub(crate) fn read(config: &str, env: Environment) -> Result<RepertoireConfig, BindingError> {
    let checked = repertoire_core::check_config(config.as_bytes())
        .map_err(|problems| BindingError::refused("config", problems))?;
    deployable(&checked, env).map_err(|rule| BindingError::rule("config", rule))?;
    Ok(checked)
}

pub(crate) fn check_config(config: &str, env: &str) -> Result<RepertoireConfig, BindingError> {
    checked("check_config", config, env)
}

pub(crate) fn themes(config: &str, env: &str) -> Result<ThemesAnswer, BindingError> {
    checked("themes", config, env).map(|c| ThemesAnswer(c.themes().to_vec()))
}
