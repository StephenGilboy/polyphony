---
id: OVT-0006
context: Site
epic: OVT
title: Chat page - model picker, streaming and safe rendering
status: done
type: edge
wave: null
branch: story/OVT-0006-chat-page
model_tier: top
paths:
  - edge/workers/overture/**
  - edge/packages/site-shell/**
  - edge/.oxlintrc.json
  - development/live/overture/**
  - development/scripts/tests/live/unit/**
depends_on: [OVT-0005, ACC-0002]
decisions: [D-38, D-80, D-84, D-85, D-86, D-88, D-120, D-121, D-122, D-123, D-124, D-354, D-375]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /chat, then they see the question box, the model picker with the default selected, a line saying nothing typed is stored, and a link to connect their own agent"
  - "the model picker lists the callable Workers AI models and, under other providers, models that can't be called here, each disabled with 'connect your own agent to use this model' in its text, with a 'Connect your own agent' link under the picker (a disabled option can't hold a link) to /connect once it exists, the home page until then (D-85)"
  - "the page passes Turnstile once, then streams each answer as it arrives, showing which Tools were called"
  - "answers are built with DOM nodes and textContent from a Markdown subset (paragraphs, lists, emphasis, inline and block code, links); innerHTML and similar sinks are never used, and a lint rule enforces it"
  - "a link becomes live only if it is https and it matches a place the site config already names (D-375): the site's origin, or a path under a configured link's origin; anything else shows as text"
  - "the conversation lives only in page memory and is gone when the tab closes"
  - "streamed answers are announced through a polite live region; the picker and input work by keyboard; axe passes in light and dark and at phone width"
  - "Given JavaScript is off, then /chat says the chat needs JavaScript and links to /connect"
  - "the chat follows D-122: each turn is the question in an article headed 'You asked' and the answer in an article headed 'Answer from <model label>'; each Tool call is shown and announced as a Glossary-word phrase, with 'Used a tool' for a Tool the page doesn't know; while streaming the answer is aria-busy and one polite status announces 'Answering', each Tool call, each finished paragraph and 'Answer complete', never a partial sentence; the virtual screen reader test pins the sequence"
  - "sending keeps focus in the question box, streaming never moves focus, and a Stop button is reachable by keyboard while an answer streams"
  - "limits, errors and an expired session are announced once, assertively, with the way forward, and the question typed is kept (D-123)"
  - "the model picker and the send card are native labelled controls, and disabled models say why in text, not only by greying (D-123)"
  - "the note under the chat says how long a chat session lasts, read from the chat config, before the first question (D-123)"
  - "Given the chat isn't configured, then /chat says the chat isn't available right now and links to connecting an agent, with no question box, and staging's live checks confirm it"
  - "Given a visitor has asked nothing yet, then the conversation says 'No questions yet. Ask one below.'"
  - "the axe, ARIA snapshot and virtual screen reader proofs of the lines above run in the gate once FU-724 lifts D-354's pause; FU-769 (release: OVT-0007) holds the chat's production release until they and chat.spec.ts are green"
security:
  - "Given model output containing HTML, script, an image, an iframe or a javascript: or data: link, when it renders, then it is plain text with no live link and nothing loads"
  - "Given model output with a link to a host not on the allowlist, or a look-alike host, then it shows as text"
  - "Given model output with bidirectional-override or zero-width characters, then they are shown visibly or removed, so text can't disguise a link"
  - "Given the page's CSP, then no inline script, no eval and no third-party script but Turnstile's runs, and Trusted Types refuse any HTML sink (the Turnstile sources are checked against Cloudflare's current docs)"
  - "Given the page, then it never writes the conversation to localStorage, sessionStorage or a cookie"
  - "Given model output with a Markdown image, then nothing is fetched and its text shows"
  - "Given a live link whose label is a different URL or host, then the real host shows beside it"
  - "Given a configured link https://example.org/someone, when the answer links another path on that host, /someone-else, or /someone/../elsewhere, then it shows as text"
tasks:
  - "one ES module, no framework: picker, form, SSE reader, renderer"
  - renderer as a pure function from text to a node description, tested without a browser; a thin DOM step builds it
  - "renderer, SSE reader, announcer and controller tested in Node; one Playwright spec (test/browser/chat.spec.ts) in real Chromium for the CSP, Trusted Types, streaming, Stop and focus, run under the a11y step's Playwright project"
---

## Intent
Let someone without an agent ask about Stephen in the browser, see which model and which Tools answered, and be certain nothing the model says can become live content in their page.

## Out of scope
Rendering Motif UIs (OVT-0008).
