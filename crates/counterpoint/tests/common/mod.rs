//! The sample Release file the `release_*` tests change one thing in: the
//! made-up Motif `garden` ("Garden log"), which keeps every rule.

use counterpoint::{CounterpointError, Release, ReleaseRefusal};
use serde_json::{Value, json};

/// A good Release file: one Tool that reads, one that writes.
pub(crate) fn garden() -> Value {
    json!({
        "format": 1,
        "kit": "0.1.0",
        "version": "1.4.0",
        "name": "Garden log",
        "manifest": {
            "contract": "0.2.2",
            "motif": "garden",
            "tools": [
                {
                    "name": "garden.beds",
                    "description": "Lists the beds and what grows in them.",
                    "input_schema": {
                        "type": "object",
                        "properties": { "bed": { "type": "string", "maxLength": 40 } },
                        "additionalProperties": false
                    },
                    "required_scope": "garden:read",
                    "annotations": { "readOnlyHint": true }
                },
                {
                    "name": "garden.water",
                    "description": "Notes that a bed was watered.",
                    "input_schema": { "type": "object", "additionalProperties": false },
                    "required_scope": "garden:write",
                    "annotations": { "readOnlyHint": false, "idempotentHint": true }
                }
            ]
        },
        "scopes": [
            {
                "scope": "garden:read",
                "effect": "read",
                "title": "See your garden",
                "says": "Beds, plants, and what needs water."
            },
            {
                "scope": "garden:write",
                "effect": "write",
                "title": "Keep your garden log",
                "says": "Notes what you planted and watered."
            }
        ],
        "storage": ["database"],
        "timers": [
            { "name": "remind", "every_hours": 24 },
            { "name": "tidy", "every_hours": 6 }
        ],
        "addresses": ["api.weather.example/v1/", "seeds.example.com/"],
        "links": ["example.com"],
        "packages": [
            { "name": "@garden/soil", "version": "2.1.0-beta.1" },
            { "name": "example", "version": "1.0.0" }
        ],
        "files": [
            { "path": "motif.js", "bytes": 48213, "sha256": "a".repeat(64) },
            { "path": "sql/0001_beds.sql", "bytes": 312, "sha256": "b".repeat(64) },
            { "path": "sql/0002_waterings.sql", "bytes": 97, "sha256": "c".repeat(64) }
        ]
    })
}

/// The good file with the value at `pointer` (RFC 6901) replaced.
pub(crate) fn with(pointer: &str, value: Value) -> String {
    let mut file = garden();
    *file.pointer_mut(pointer).unwrap() = value;
    file.to_string()
}

/// The good file with the member `key` of the object at `pointer` set.
pub(crate) fn adding(pointer: &str, key: &str, value: Value) -> String {
    let mut file = garden();
    let object = file.pointer_mut(pointer).unwrap().as_object_mut().unwrap();
    object.insert(key.to_owned(), value);
    file.to_string()
}

/// The good file without the member `key` of the object at `pointer`.
pub(crate) fn without(pointer: &str, key: &str) -> String {
    let mut file = garden();
    let object = file.pointer_mut(pointer).unwrap().as_object_mut().unwrap();
    object.remove(key).unwrap();
    file.to_string()
}

/// Why `text` is refused.
pub(crate) fn refused(text: &str) -> CounterpointError {
    Release::read(text.as_bytes()).unwrap_err()
}

/// The refusal `why` at `at`.
pub(crate) fn at(at: &str, why: ReleaseRefusal) -> CounterpointError {
    CounterpointError::InvalidRelease {
        at: at.to_owned(),
        why,
    }
}
