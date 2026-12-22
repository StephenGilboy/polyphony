---
id: FU-352
picked_up_by: "FUG-0010"
status: "done: OVT-0010 PR 2: Overture renders the twin itself, from the same checked tree as the HTML (`compose/text.ts`); it uses neither `textMarkdown` nor Markdown from Fugue"
---

FUG-0002: decide the Markdown source for Overture's twins. Overture gets Posts through PublicChat as answers, not signed text, so it can't call `textMarkdown`: either `fugue.read` carries each Text Block's Markdown (computed in the Motif through the binding), or Overture gets a checked reader for public answers. `textMarkdown` is provisional until then.
