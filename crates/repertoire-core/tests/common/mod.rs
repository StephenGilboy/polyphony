//! What more than one of these test files needs.

use counterpoint::FormRequest;
use repertoire_core::{FormField, FormSchema};
use serde_json::{Value, json};

/// The form as the Worker sends it, read by Counterpoint's own check.
pub fn counterpoint_takes(message: &str, schema: &FormSchema) -> bool {
    let fields: serde_json::Map<String, Value> = schema
        .properties
        .fields()
        .iter()
        .map(|(name, field)| {
            let field = match field {
                FormField::Boolean {
                    title,
                    description,
                    default,
                } => {
                    json!({"type": "boolean", "title": title, "description": description, "default": default})
                }
                FormField::String {
                    title,
                    options,
                    default,
                } => {
                    let options: Vec<Value> = options
                        .iter()
                        .map(|o| json!({"value": o.value, "title": o.title}))
                        .collect();
                    json!({"type": "choice", "title": title, "options": options, "default": default})
                }
            };
            (name.clone(), field)
        })
        .collect();
    let sent = json!({"message": message, "fields": fields, "required": schema.required});
    FormRequest::from_json(&sent.to_string()).is_ok()
}
