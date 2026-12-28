//! The JSON Schemas of the wrapper's own wire types (the call contexts),
//! committed under `crates/counterpoint-wasm/schema/` for the TypeScript
//! generator, checked byte for byte like Counterpoint's. To refresh:
//!
//! ```text
//! COUNTERPOINT_WRITE_SCHEMA=1 cargo test -p counterpoint-wasm --test schema_export
//! ```
//!
//! which writes and still fails if it changed anything; refused when `CI` is set.

#[cfg(test)]
mod schema_export {
    use std::fs;
    use std::path::Path;

    use counterpoint_wasm::{
        CallContextWire, ChatCallContextWire, OwnerPageContextWire, PageCallContextWire,
    };
    use schemars::schema_for;

    #[test]
    fn the_committed_schema_files_match_what_the_types_export() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("schema");
        let mut text = serde_json::to_string_pretty(&schema_for!(CallContextWire)).unwrap();
        text.push('\n');
        let mut chat = serde_json::to_string_pretty(&schema_for!(ChatCallContextWire)).unwrap();
        chat.push('\n');
        let mut page = serde_json::to_string_pretty(&schema_for!(PageCallContextWire)).unwrap();
        page.push('\n');
        let mut owners = serde_json::to_string_pretty(&schema_for!(OwnerPageContextWire)).unwrap();
        owners.push('\n');
        let files = [
            ("call_context.schema.json", text),
            ("chat_call_context.schema.json", chat),
            ("owner_page_context.schema.json", owners),
            ("page_call_context.schema.json", page),
        ];
        let write = std::env::var("COUNTERPOINT_WRITE_SCHEMA").is_ok_and(|v| !v.is_empty());
        let ci = std::env::var("CI").is_ok_and(|v| !v.is_empty());
        let mut problems = Vec::new();
        for (name, text) in &files {
            let path = dir.join(name);
            if fs::read_to_string(&path).ok().as_deref() == Some(text.as_str()) {
                continue;
            }
            assert!(!(write && ci), "schema write mode is refused in CI");
            if write {
                fs::create_dir_all(&dir).unwrap();
                fs::write(&path, text).unwrap();
                problems.push(format!("rewrote {name}; review and commit it"));
            } else {
                problems.push(format!("{name} differs from what the types export"));
            }
        }
        for entry in fs::read_dir(&dir).unwrap() {
            let entry = entry.unwrap().file_name().to_string_lossy().into_owned();
            if !files.iter().any(|(name, _)| *name == entry) {
                problems.push(format!("{entry} is not an exported schema"));
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }
}
