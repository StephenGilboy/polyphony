---
group: "2026-12-26 Agents use the Owner's Tools (FUG-0018, FUG-0019, FER-0026)"
---

### D-464 One short screen connects the Owner's apps, and agents may write drafts [a short screen without lists, and agents acting on the blog, DECIDED 2026-12-26 by Stephen; mechanics PROPOSED; written by FER-0026; replaces D-449's question; amends D-345 and D-461]
- **The set.** The agents' set gains `fugue:read_private` and `fugue:write`. It may now hold a Scope that can publish, but only one whose Motif asks the Owner first (D-462). Today that is `fugue:write` alone. Each further one is a decision.
- **No question.** An app that asks for Public Scopes only gets the agents' set. An app that names a Private Scope outside the set gets what it asked for. The Owner is not asked which.
- **The screen.** The app's name and where it returns to, two sentences, the code, Connect and Cancel. FER-0014's warnings stay. The Scopes are listed on the Grants page, not here.
- **The two sentences.** "<App> and your agents can read and draft for you on your blog, and read your profile and Lessons. They can't change what the public sees on your blog without asking you." For an app outside the set: "<App> can do everything it asked for in your name, and it won't ask first. Connect it only if you use it yourself."
- **One reconnect.** The Owner revokes the old connection and connects once more after the release.

*Why:* the Owner wants to use the Tools without reading permissions. A list nobody reads protects nobody; the question before publishing does.
*What it costs:* an app the Owner connects by mistake can read drafts and spoil them. Before, it got only public things unless the Owner answered yes. The code, the name and the return address are what stands against that.
*Alternatives:* keep the question (one more thing to understand at each connect); always give the set (the Owner's own app could then never approve a Lesson).
