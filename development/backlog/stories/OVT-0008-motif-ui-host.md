---
id: OVT-0008
context: Site
epic: OVT
title: Motif UIs in the chat, as an MCP Apps host
status: withdrawn
type: security
wave: null   # withdrawn (D-434); was after OVT-0006 and the MUI epic
branch: story/OVT-0008-apps-host
model_tier: top
paths:
  - edge/workers/overture/**
  - development/threat-model.md
depends_on: [OVT-0006, ACC-0002]
decisions: [D-35, D-38, D-42, D-82, D-83, D-86, D-89, D-120, D-121]
blocked_by_oq: []
acceptance:
  - "Given a Public Tool whose manifest declares a ui:// resource, when the chat calls it, then the chat renders that UI the way the MCP Apps extension specifies, in a sandboxed iframe"
  - "the UI talks to the page only through the extension's JSON-RPC over postMessage, and every message is logged by type"
  - "a Tool call the UI asks for goes through PublicChat and the same D-83 limits, and only after the visitor clicks"
  - "the host frame around each UI names the Motif it came from, so a UI can't pass itself off as the page"
  - "views are read through PublicChat, so only views of Public Tools ever reach the page, and a view whose SHA-256 doesn't match its manifest pin is refused"
  - "the threat model gains the boundary between Motif UI content and the page"
  - "each hosted Motif UI's iframe has a title naming the Motif and the view, focus moves into it and back out by keyboard without a trap, and the host chrome around it passes the a11y testkit"
security:
  - "Given UI content that tries to read the page, its cookies or storage, then the sandbox and origin separation stop it"
  - "Given UI content that asks for a Tool outside the Public scope, then PublicChat refuses it"
  - "Given UI content that floods postMessage or asks for Tool calls in a loop, then it is throttled and the turn's limits apply"
  - "Given Motif A's UI asking for a Tool of Motif B, then it is refused: a UI reaches only its own Motif's Tools"
  - "Given UI content that draws a sign-in, email or credential form, then it can't post a form to any other origin, and the host frame shows it is Motif content, not the site"
  - "Given UI content that tries to navigate the top page, open pop-ups or load third-party scripts, then the sandbox and the UI CSP refuse"
tasks:
  - "research (D-42): the MCP Apps extension spec and host guidance at the time, and the MUI epic's decisions"
  - choose the sandbox origin and UI CSP in the plan
---

## Intent
**Withdrawn (2026-12-23, D-434):** on the website Overture draws everything itself, from Panels (D-381), so its chat doesn't host Motif UIs. Nothing here gets built.

Let the chat show the same interactive Motif UIs a visitor's own agent would, so the browser path and the agent path look alike, without giving UI content any reach into the page or beyond the Public scope.

## Notes
How Motifs declare views is proposed in the MUI planning (D-62, D-63, in review as of 2026-12-06): view URIs `ui://<motif>/<view>`, MIME `text/html;profile=mcp-app`, read through Cadence's `resources/read` with signed claims and only when the caller can see a Tool naming the view; views carry their own strict CSP, declare no extra domains or permissions, are pinned by SHA-256 in the manifest, and never use `ui/message` or `ui/update-model-context`. The MCP Apps spec (2026-01-26) has web hosts use a separate-origin sandbox proxy, so Overture needs its own sandbox origin, not `stephengilboy.com`; the plan names it (D-46 naming) and adds it to INFRA's route table. For PublicChat (D-82) this means a `readView()` beside `listTools()`, still fixed to the Public scope. Re-survey D-62 and D-63 as merged (FU-085).
