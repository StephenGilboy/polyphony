---
group: "2026-12-26 Agents use the Owner's Tools (FUG-0018, FUG-0019, FER-0026)"
---

### D-464 One short screen connects the Owner's apps, and agents in claude.ai may write drafts [a short screen without lists, and agents acting on the blog, DECIDED 2026-12-26 by Stephen; giving the set to claude.ai only is PROPOSED and not decided by Stephen; the other mechanics PROPOSED; written by FER-0026; replaces D-449's question; amends D-345 and D-461]
- **The set.** The agents' set gains `fugue:read_private` and `fugue:write`. It may now hold a Scope that can publish, but only one whose Motif asks the Owner first (D-462). Today that is `fugue:write` alone. Each further one is a decision.
- **Who gets it.** Only an app on a short list of **agent apps** in Fermata's code, each known by its exact return address. Today that is claude.ai alone (`https://claude.ai/api/mcp/auth_callback`). It gets the set when it asks for nothing outside it, its request names our own `resource` exactly once, Tonic, Fugue and Repertoire are live, and an authenticator is set up. A new entry is a decision.
- **Every other request gets what it asked for,** and no more. The Owner isn't asked which. An app such as Claude Code gets the set by asking for exactly its Scopes.
- **The screen.** The app's name and where it returns to, a few plain sentences, the code where one is needed (D-34), Connect and Cancel. FER-0014's warnings stay. The Scopes are listed on the Grants page, not here.
- **The sentences,** each true for every request that reaches it:
  - *The set:* "<App> and your agents can read your profile, blog and Lessons, write drafts for your blog, keep notes, and propose Lessons. Your blog asks before anything goes public, and <App> shows you the question."
  - *Private Scopes it asked for:* "<App> can" and one fixed plain phrase for each, such as "change your profile without asking you first" or "publish Lessons". Then "Connect only apps you trust."
  - *Public Scopes only:* "<App> can use what any visitor's app can use here. It can't see or change anything private."
- **One reconnect.** The Owner revokes the old connection and connects once more after the release.

*Why:* the Owner wants to use the Tools without reading permissions. A list nobody reads protects nobody; the question before publishing does.
*What it costs:* an app that holds `fugue:write` can also publish, because Fugue asks the app and the app can answer yes itself (D-462). For the set, that means trusting claude.ai, in every place where Claude uses this connection: chats, project threads, the desktop and phone apps, Cowork, and coding sessions, where an agent also has a shell. Each has to show the question to the Owner. Tried on 2026-12-26: an ordinary chat and a project thread, nothing else. The page can't tell whose claude.ai account is asking, so a connection the Owner didn't start must not get a code. An app that asks for `fugue:write` by name gets it after a code, as today, and the screen says so in words. There is no choice on the screen to give an app less than it asked for.
*Alternatives:* give the set to every app (simpler, but any app connected by mistake could then publish); keep the question (one more thing to understand at each connect); show the Scopes (MCP's security page asks proxies for that; plain phrases say the same to somebody who doesn't read Scope names); the Owner keeps the list in a setting (one more thing to run, for one entry).
