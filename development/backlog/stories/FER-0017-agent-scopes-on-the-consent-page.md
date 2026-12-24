---
id: FER-0017
context: Access
epic: FER
title: On the consent page the Owner can give an app exactly his agents' Scopes, whatever it asked for
type: security
wave: null   # after FER-0014
branch: story/FER-0017-agent-scopes-on-the-consent-page
model_tier: top
paths:
  - crates/counterpoint/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/src/**
  - edge/workers/fermata/test/**
  - edge/workers/overture/public/connect/assets/overture.css   # PR 3: the radios' look, which Fermata's pages share
  - edge/packages/site-shell/asset-manifest.json   # PR 3: that file's hash
  - edge/packages/site-shell/README.md   # PR 3: a radio goes inside its label
  - development/live/attack/**
  - development/live/fermata/**
  - development/scripts/tests/live/**
  - development/runbooks/owner-sign-in.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [FER-0004, FER-0007, FER-0014]
decisions: [D-10, D-34, D-195, D-345, D-357, D-379, D-446, D-449]
blocked_by_oq: []
acceptance:
  - "Given the Owner and an app that asked for Public Scopes only, when the consent page is shown, then the page asks whether any of his agents will use the app. \"Yes, even if I use it too\" comes first and \"No, only me\" second, each answer lists the Scopes it gives, and neither answer is selected when the page opens"
  - "Given the Owner answered yes and approved, then the Grant is held for his code, and once released it holds exactly repertoire:read, repertoire:shelf and repertoire:propose, whatever the app asked for"
  - "Given the \"No, only me\" answer, then the page says that anything that uses the app gets everything listed, and that it can publish when a listed Scope can; and when the Owner chooses it, the request goes on exactly as it does today"
  - "Given an approval arrives with no answer, whatever the page started with, then the page comes back with an error that names the question, the Sign-in link still works, and nothing is held or granted"
  - "Given the app asked for fewer Scopes than the agents' set, then the page marks each Scope it would add as not asked for"
  - "Given the request already comes to exactly the agents' set, then there is no question and the request is held for a code, as today"
  - "Given the Owner presses Deny, then no answer is needed and the app gets access_denied"
  - "Given a request held after either answer, then the code page, the waiting and ended pages, the Owner alert and its digest line say what the app would get, never that the app asked for it, and each mail still names its environment"
  - "Given a Grant that holds exactly the agents' Scopes, when it is refreshed naming other Scopes, then the new token holds the Grant's three and the answer names them"
  - "Given the Grants page, when a Grant holds exactly the agents' Scopes, then it says the Grant is for the Owner's agents"
  - "Given Repertoire isn't live in the environment, or no authenticator is set up, then the choice isn't offered"
  - "The choice, its error and the code page pass the a11y checks in every look, by keyboard and at 400% zoom"
security:
  - "Given a Visitor, when the consent page is shown, then there is no choice; and when a Visitor's browser posts the agents' choice anyway, then nothing is granted"
  - "Given the agents' choice, then it can never add repertoire:curate or any Scope outside the fixed set, whatever the app or the form sends"
  - "Given a form with two choices, an unknown one, or one the page didn't offer, then nothing is granted and the link isn't spent"
  - "Given the read that says whether an authenticator is set up fails, when the consent page is opened or answered, then the answer is unavailable, the link isn't spent and nothing is held or granted; only a read that finds none set up hides the question"
  - "Given an approval from a page that showed the question when there is none now, or from a page without it when there is one now, then nothing is held or granted, the link isn't spent and the page is shown again"
  - "Given Repertoire stops being live between the hold and the code, then nothing is released (D-379)"
  - "Given a refresh of any Grant that doesn't hold exactly the agents' Scopes, then it is narrowed to what it names, as today"
  - "Given the agents' set changed after a Grant was made, when that Grant is used or refreshed, then it never holds more than it was given"
  - "Given a refresh of an agents' Grant that names repertoire:curate as well, then the token holds the three Scopes and nothing more"
tasks:
  - the fixed set and its rule in Counterpoint; the authorization and refresh rules in Fermata
  - whether an authenticator is set up, with a failed read told apart; the words on the hold's pages and in the Owner alert
  - the question on the consent page and the name on the Grants page
---

## Intent
A chat app's connector can't say which Scopes it wants, so the Owner has no way to give his agents only what they need. He should be able to choose that himself, once, on the page where he approves the app.

## Notes
- From REP-0008's plan, step 3. Picks up FU-326. REP-0008's PR 2 tries it with a real connector.
- The set is D-345's Agent Grant. Changing it is a decision.
- The Owner picked the page's start on the design board on 2026-12-23: no answer selected (option A, D-449).
- FU-326 also asked for choosing any Private Scope on the page. That part is dropped, not done: nobody needs it today.

## Out of scope
- Ticking Scopes one by one, and sets for other kinds of app.
- A new kind of Subject for agents (FU-713), and a longer life for this Grant (D-358).
