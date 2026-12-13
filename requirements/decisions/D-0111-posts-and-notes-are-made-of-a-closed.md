---
group: "2026-12-07 Fugue"
---

### D-111 Posts and Notes are made of a closed set of Blocks, checked in Rust [PROPOSED 2026-12-07; Stephen asked for interactive content 2026-12-07]
- A **Post** is long form: slug, title, summary, Tags, published and updated dates, a revision, and a list of Blocks. A **Note** is short: one Text block under a length limit, a published date, no title. Both are Stephen's own words.
- **Blocks** are a closed set: Text (a Markdown subset parsed in Rust into a tree of paragraphs, headings, lists, emphasis, inline code and links; raw HTML is refused, not escaped), Code (language tag and text), Quote, **Prompt** (a question Stephen asks readers; Responses can name it) and **Poll** (a question with two to six fixed choices). Nothing else; a new Block kind is a code change in `fugue-core` with its own tests. Images are not in v1: they need an upload path, type and size checks and a way to serve them on pages, feeds and in clients (FU-175).
- Links in Text are https only and kept as data (text and URL), never as markup. Every Post and Note passes the same email and phone net as Tonic and Arpeggio (D-51, FU-074) before it can be published.
- Every rendering (agent text, MCP App view, web page, Markdown twin, feed) is built from the same checked Block tree by pure functions, so they can't say different things (D-86's rule).
*Why:* interactive pieces that can't carry code: a Prompt or Poll is data that each surface renders its own safe way, so a post can ask readers something without any script of its own.
*Alternatives:* arbitrary HTML or MDX with components (an XSS surface in every client that renders it); plain Markdown with no interactive blocks (not the interactive content Stephen asked for).
