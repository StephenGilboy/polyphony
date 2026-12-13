---
id: FU-209
picked_up_by: "FUG-0004, FUG-0008, FUG-0010"
status: "open"
---

Renderers of the Block tree (the post view, Overture's pages and feeds, Markdown twins) escape every Text and Code node, put Code only in code elements, and never turn a bare URL in Text into a link: only Link nodes are links (B16; FUG-0001 plan review item 3). FUG-0004's publish command normalises line endings to `\n` before checking, since `\r` is refused.
