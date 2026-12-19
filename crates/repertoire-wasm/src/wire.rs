//! Wire inputs the Worker builds.

use repertoire_core::Environment;
use schemars::JsonSchema;

use crate::envelope::BindingError;

/// Where the call runs, as the Worker passes it: the word itself (not JSON
/// text), from its own deploy variable (D-349). `local` is `wrangler dev`
/// and the tests. Anything else is `InvalidEnvironment`.
#[derive(Debug, Clone, Copy, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum EnvironmentWire {
    /// A developer's machine and the tests.
    Local,
    /// Staging (D-46).
    Staging,
    /// Production.
    Production,
}

/// The environment, or `InvalidEnvironment` with nothing from the input.
pub(crate) fn environment(text: &str) -> Result<Environment, BindingError> {
    Environment::parse(text).map_err(|_| BindingError::InvalidEnvironment)
}
