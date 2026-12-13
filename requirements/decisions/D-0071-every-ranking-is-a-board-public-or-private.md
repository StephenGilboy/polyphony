---
group: "2026-12-06 Arpeggio"
---

### D-71 Every ranking is a Board, public or private; Visitors read public Boards [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED; amends the JR outline's "read on public sample data"]
*Stephen's requirement:* generalise the ranker so anything that follows the same pattern can use it. Each ranking is its own project with its own data and rules. Some are public ones he shows (fun ones, such as music he likes for the car or for work); some are private lists he doesn't show.
- A **Board** is one decision: a Rubric, its Options and their Criterion scores, a title and summary, a revision, and a **Visibility**, public or private. A new Board is private; only an explicit publish makes it public, and unpublishing makes it private again at once.
- The Public scope `arpeggio:read` lets any Visitor list Stephen's public Boards, read a public Board's Rubric and Ranking, and explain an Option on it. The **Public view** of a Board leaves out Option notes, which are the Owner's own. A private Board answers exactly as a Board that doesn't exist.
- `arpeggio:read` also covers **try-your-own** ranking: `arpeggio.rank` takes a Rubric and Options in the call and returns the Ranking. Arpeggio stores nothing from it, and its log line holds counts, never arguments.
- Visitors never write. Which Boards a caller may see, and which fields, is a pure function in `arpeggio-core` (D-24), not a decision in the Worker.
- Public Boards are Stephen's own content, published through the Tools into production storage, never into this repo. A Board's Public view is checked like Tonic's text (no email addresses or phone numbers, D-51's net) when it is published and on every later write while it is public; what he chooses to show is his call.
- Board ids are random, so they reveal nothing about private Boards. No Board answer is cached, so unpublishing takes effect on the next call; it can't recall what a Visitor already read.
*Why:* one model serves fun public rankings and private ones alike; Visitors see the engine working on real, harmless examples and can try it on their own choices, while Arpeggio still holds no Visitor data, so D-39 has nothing new to cover.
*Alternatives:* try-your-own only (shows the engine but nothing of Stephen's); saved Boards for every Visitor (adds personal data, retention, erasure and storage abuse for little gain in a showcase).
