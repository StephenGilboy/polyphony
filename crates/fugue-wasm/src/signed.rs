//! The signed Post index (FUG-0003, FU-355): the index verifying keys as a
//! handle, the split the shell verifies with Web Crypto, the accept that
//! runs every check after the signature, and the floor for an index the
//! shell already holds. The signature itself is Web Crypto's (D-25).

use counterpoint::KeyId;
use fugue_core::{
    Generation, IndexVerifyingKeys, accept_signed_post_index, index_at_least as core_at_least,
    split_signed_index as core_split,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::wasm_bindgen;

use crate::envelope::{BindingError, answer, shape, whole, wire};
use crate::keys::secret;
use crate::publishing::{Index, environment};
use crate::wire_limits::{fit, items};

/// One index verifying key: its id and its 32-byte Ed25519 public key in
/// unpadded base64url.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct IndexKeyWire {
    /// The key id an index names.
    pub kid: String,
    /// The public key: 32 bytes in unpadded base64url.
    pub key: String,
}

/// The index verifying keys the core accepted, or why not.
#[wasm_bindgen]
pub struct IndexKeys(Result<IndexVerifyingKeys, BindingError>);

/// The key ids of an accepted set, in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct IndexKeysStatus {
    /// The key ids.
    pub kids: Vec<String>,
}

#[wasm_bindgen]
impl IndexKeys {
    /// The set from `keys`, `[{"kid", "key"}]`, checked by the core: no
    /// empty set, repeated kid or key, and no weak, small-order or
    /// non-canonical key.
    #[wasm_bindgen(constructor)]
    pub fn new(keys: &str) -> IndexKeys {
        IndexKeys(make(keys))
    }

    /// The key ids, or why the set was refused. Never a key.
    pub fn status(&self) -> String {
        answer(self.get().map(|k| IndexKeysStatus {
            kids: k.key_ids().map(|id| id.as_str().to_owned()).collect(),
        }))
    }
}

impl IndexKeys {
    pub(crate) fn get(&self) -> Result<&IndexVerifyingKeys, BindingError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

fn make(keys: &str) -> Result<IndexVerifyingKeys, BindingError> {
    fit("IndexKeys", "keys", keys)?;
    let list: Vec<IndexKeyWire> = wire(keys, "keys")?;
    items("IndexKeys", "keys", list.len())?;
    let pairs = list
        .iter()
        .enumerate()
        .map(|(i, k)| {
            let id =
                KeyId::try_from(k.kid.as_str()).map_err(|_| shape(format!("keys[{i}].kid")))?;
            Ok((id, secret(&k.key, &format!("keys[{i}].key"))?))
        })
        .collect::<Result<Vec<_>, BindingError>>()?;
    Ok(IndexVerifyingKeys::from_pairs(&pairs)?)
}

/// What the shell verifies: the key id, how many leading bytes of the text
/// the signature covers, and the 64 signature bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct SplitIndex {
    /// The key id the index names.
    pub kid: String,
    /// The signature covers the text's first `input_len` bytes (ASCII).
    pub input_len: usize,
    /// The Ed25519 signature.
    pub signature: Vec<u8>,
}

/// Splits a signed Post index for the shell's Web Crypto check, without
/// reading its JSON.
#[wasm_bindgen]
pub fn split_signed_index(text: &str) -> String {
    answer(fit("split_signed_index", "text", text).and_then(|()| {
        let p = core_split(text)?;
        Ok(SplitIndex {
            kid: p.kid().as_str().to_owned(),
            input_len: p.input_len(),
            signature: p.signature().to_vec(),
        })
    }))
}

/// The floor as the shell passes it: 0 for none yet, otherwise a
/// generation.
pub(crate) fn floor(n: f64) -> Result<Option<Generation>, BindingError> {
    match whole(n, "floor")? {
        0 => Ok(None),
        g => Generation::new(g).map(Some).ok_or_else(|| shape("floor")),
    }
}

/// The Post index in `text`, which the shell has verified with Web Crypto
/// over the bytes [`split_signed_index`] named: every check after the
/// signature (a known kid, the index for `environment`, a generation at
/// least `floor`), as a handle whose `status` says what was refused.
#[wasm_bindgen]
pub fn accept_signed_index(keys: &IndexKeys, text: &str, environment: &str, floor: f64) -> Index {
    Index::from_result(accepted(keys, text, environment, floor))
}

fn accepted(
    keys: &IndexKeys,
    text: &str,
    env: &str,
    at_least: f64,
) -> Result<fugue_core::PostIndex, BindingError> {
    fit("accept_signed_index", "text", text)?;
    fit("accept_signed_index", "environment", env)?;
    let env = environment(env, "environment")?;
    let floor = floor(at_least)?;
    Ok(accept_signed_post_index(keys.get()?, text, env, floor)?)
}

/// Whether an index the shell holds is still at least `floor`, the highest
/// generation accepted anywhere: `null`, or `index_went_back`.
#[wasm_bindgen]
pub fn index_at_least(index: &Index, floor: f64) -> String {
    answer((|| -> Result<(), BindingError> {
        let f = self::floor(floor)?;
        Ok(core_at_least(index.get()?, f)?)
    })())
}
