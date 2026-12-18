---
id: FU-190
picked_up_by: "ANT-0003 (a refused direct send names the Field by its label and says what is accepted); FU-765 (the elicitation form's wording)"
status: "open"
---

`antiphon-core` checks the words of every Intake form (D-123): each Field has a title and, where its kind needs one, a format description; choices are titled enums (`oneOf` with `const` and `title`, MCP SEP-1330); labels are unique within a form; a refused answer names the Field by its label and says what is accepted. ANT-0001 (in flight) is left alone; this lands with the Vocabulary check.
