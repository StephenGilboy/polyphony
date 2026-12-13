---
id: FU-024
picked_up_by: "Next story that touches `crates/counterpoint`"
status: "closed: CTR-0004 (PR #34) reworded the docs, made `visit_f64` refuse non-finite numbers (unreachable through serde_json text, which refuses out-of-range numbers first) and moved Tool call into a new Gateway section of the Glossary"
---

Counterpoint wording and one behaviour: `manifest.rs`'s doc says a caller-built Value of any depth is refused without recursion; reword to "the check itself does not recurse" (drop "recurses"). `StrictVisitor::visit_f64` should refuse non-finite numbers rather than map them to null. `ToolManifest::new`'s doc should say a manifest over 64 KiB built in code is refused by `from_json`. GLOSSARY puts "Tool call" under Contract while D-31 lists it under Gateway; make them agree.
