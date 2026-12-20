---
id: FU-784
picked_up_by: "OVT-0006 (renderer), OVT-0007 PR 1 (trailing slashes)"
status: "done"
release: OVT-0007
---

Dec 19 security review: the chat's link allowlist (D-375) is computed and put on the page, but no client renderer applies it yet, and the threat model makes it the control for injected links (B5). OVT-0006's acceptance already requires it; this ties it to the release: the renderer and its tests against the real matcher must be on `main` before OVT-0007's production approval. Also normalise trailing slashes in `linkPlaces`, so a configured link to an origin root doesn't allow the whole foreign origin and a link ending in `/` still matches its own paths.

Done: the renderer applies D-375 on `main` (OVT-0006, `chat.js` `linkAllowed`); OVT-0007 PR 1 makes a foreign root an exact place (that one page) and drops trailing slashes in `linkPlaces`, with tests against the real matcher (`test/node/chat-render.test.ts`, `test/domain/chat-places.test.ts`).
