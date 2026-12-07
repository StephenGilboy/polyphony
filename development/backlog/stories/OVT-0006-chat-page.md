---
id: OVT-0006
context: Site
epic: OVT
title: Chat page - model picker, streaming and safe rendering
type: edge
wave: null
branch: story/OVT-0006-chat-page
model_tier: top
paths:
  - edge/workers/overture/**
depends_on: [OVT-0005, ACC-0002]
decisions: [D-38, D-80, D-84, D-85, D-86, D-88, D-120, D-121, D-122, D-123, D-124]
blocked_by_oq: []
acceptance:
  - "Given a visitor opens /chat, then they see the question box, the model picker with the default selected, a line saying nothing typed is stored, and a link to connect their own agent"
  - "the model picker lists the callable Workers AI models and, under other providers, models that can't be called here, each disabled with 'connect your own agent to use this model' linking to /connect (D-85)"
  - "the page passes Turnstile once, then streams each answer as it arrives, showing which Tools were called"
  - "answers are built with DOM nodes and textContent from a Markdown subset (paragraphs, lists, emphasis, inline and block code, links); innerHTML and similar sinks are never used, and a lint rule enforces it"
  - "a link becomes live only if it is https and its host is on the allowlist in config; anything else shows as text"
  - "the conversation lives only in page memory and is gone when the tab closes"
  - "streamed answers are announced through a polite live region; the picker and input work by keyboard; axe passes in light and dark and at phone width"
  - "Given JavaScript is off, then /chat says the chat needs JavaScript and links to /connect"
  - "the chat follows D-122: each turn is an article with a heading; while streaming the answer is aria-busy and one polite status announces 'Answering', each Tool call, each finished paragraph and 'Answer complete', never a partial sentence; the virtual screen reader test pins the sequence"
  - "sending keeps focus in the question box, streaming never moves focus, and a Stop button is reachable by keyboard while an answer streams"
  - "limits, errors and an expired session are announced once, assertively, with the way forward, and the question typed is kept (D-123)"
  - "the model picker and the send card are native labelled controls, and disabled models say why in text, not only by greying (D-123)"
security:
  - "Given model output containing HTML, script, an image, an iframe or a javascript: or data: link, when it renders, then it is plain text with no live link and nothing loads"
  - "Given model output with a link to a host not on the allowlist, or a look-alike host, then it shows as text"
  - "Given model output with bidirectional-override or zero-width characters, then they are shown visibly or removed, so text can't disguise a link"
  - "Given the page's CSP, then no inline script, no eval and no third-party script but Turnstile's runs, and Trusted Types refuse any HTML sink (the Turnstile sources are checked against Cloudflare's current docs)"
  - "Given the page, then it never writes the conversation to localStorage, sessionStorage or a cookie"
tasks:
  - "one ES module, no framework: picker, form, SSE reader, renderer"
  - renderer as a pure function from text to a node description, tested without a browser; a thin DOM step builds it
  - Playwright tests for streaming, keyboard, and every rendering scenario above
---

## Intent
Let someone without an agent ask about Stephen in the browser, see which model and which Tools answered, and be certain nothing the model says can become live content in their page.

## Out of scope
Rendering Motif UIs (OVT-0008).
