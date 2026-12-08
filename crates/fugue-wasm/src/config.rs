//! The Fugue config, checked once per isolate by the core's `check_config`
//! and kept in WASM as a handle.

use fugue_core::{FugueConfig, check_config};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer};
use crate::wire_limits::fit;

/// A config the core checked, or why it refused it. Only `check_config`
/// makes the config inside.
#[wasm_bindgen]
pub struct Config(Result<FugueConfig, BindingError>);

#[wasm_bindgen]
impl Config {
    /// Checks `text` with `check_config`.
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str) -> Config {
        Config(fit("Config", "text", text).and_then(|()| Ok(check_config(text.as_bytes())?)))
    }

    /// `null` if the core accepted the config, or why it didn't.
    pub fn status(&self) -> String {
        answer(self.get().map(|_| ()))
    }
}

impl Config {
    pub(crate) fn get(&self) -> Result<&FugueConfig, BindingError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}
