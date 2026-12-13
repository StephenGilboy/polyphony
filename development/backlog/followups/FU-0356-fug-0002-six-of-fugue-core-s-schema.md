---
id: FU-356
picked_up_by: "The next story that changes `fugue-core`'s public schemas"
status: "open: re-pointed by FUG-0003. The new search answer schema is also titled `PublicAnswer` (generic instantiations keep schemars' title); `gen.mjs` names it `SearchAnswer` by file name. Give the roots distinct titles with wrapper types in a story that changes the schemas anyway"
---

FUG-0002: six of `fugue-core`'s schema roots are titled `PublicAnswer`; give them distinct titles when FU-225 changes `latest.schema.json` anyway, so `gen.mjs` can name root types by title again.
