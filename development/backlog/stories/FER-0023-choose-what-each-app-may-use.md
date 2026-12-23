---
id: FER-0023
context: Access
epic: FER
title: The Owner chooses which added Motifs each app may use
type: security
wave: null   # after FER-0017, FER-0022 and CTR-0011; before hosting
branch: story/FER-0023-choose-what-each-app-may-use
model_tier: top
paths:
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - edge/workers/cadence/**
  - development/live/**
  - development/runbooks/owner-sign-in.md
  - development/threat-model.md
  - development/review/abuse-cases.md
  - GLOSSARY.md
depends_on: [CTR-0011, FER-0017, FER-0022]
decisions: [D-10, D-34, D-195, D-291, D-379, D-414, D-418]
blocked_by_oq: []
acceptance:
  - "Given an approved Motif, when the Owner connects an app, then the consent page lists that Motif's Scopes in the approved words, and none is ticked"
  - "Given FER-0017's choice for the Owner's agents, when it is made, then the Grant holds exactly that fixed set, whatever is ticked, and the page shows the ticks under the answer 'No, only me'"
  - "Given an app that asks for exactly the agents' set, when an added Motif is running, then the page asks FER-0017's question too, and the ticks are under 'No, only me'"
  - "Given FER-0017's question can't be asked, such as when Repertoire isn't live, then the ticks stand beside what the app asked for, with a line that says to tick nothing for an app that agents use"
  - "Given the Owner's ticks and a valid code, then the Grant holds what the app asked for and exactly the ticked Scopes, for seven days, and the token's answer names them"
  - "Given 'Connect without private features', then the Grant holds only Public Scopes, and it needs no code unless FER-0018 is on main, which holds every app for one (D-443)"
  - "Given no added Motif is running, then the consent page is as FER-0017 left it"
  - "Given a held Installed Scope, when Cadence checks the token, then Fermata names it with its effect, and Cadence accepts it for the Owner"
  - "Given a Grant with an added Motif's Scope, when its code is exchanged, or it is refreshed, naming other Scopes, then the new token still holds the whole Grant, and the answer names it"
  - "Given a Motif is removed, when an app that held its Scope makes its next call, then that Scope is gone and everything else still works"
  - "Given a Motif is paused and started again, then the app has its Scope back on its next call, without signing in again"
  - "Given the Grants page, then each app's row names the added Motifs it may use"
  - "Given the page that asks before removing a Motif, that allows an update which changes a Scope, or that goes back to a version with another Scope, then it names the apps that will lose it"
  - "Given ticks that come to more Scopes than a Grant can hold, when the form is posted, then the page says so, and the Sign-in link still works"
security:
  - "Given a Visitor who asks for an added Motif's Scope, at any step, then every answer is byte for byte the one for a Scope that does not exist"
  - "Given a form posted with a Scope that wasn't on offer, or for a Motif that was updated, paused, removed or added again since the page was shown, then nothing is granted, the page comes back with what is on offer now, and the Sign-in link still works"
  - "Given the same change between the form and the code, when the code is posted, then nothing is released, no code is counted, and the page says to connect the app again"
  - "Given an app was given a Scope as a read, when an update makes it a write or changes its words, then the app doesn't hold it until it connects again"
  - "Given a Grant made before a Motif was removed, when the Motif is added again, then the Grant doesn't get its Scope back"
  - "Given an app that asks for exactly the agents' set, when the Owner approves without ticking anything, then the Grant holds that set and nothing of an added Motif"
  - "Given a Grant that holds any added Motif's Scope, then it is never treated or named as the agents' Grant, whatever its other Scopes are"
  - "Given an app with ticked Scopes, when the Owner is asked for the code or mailed about it, then the code page, the mail and the Audit entry name every ticked Scope, with the Motif's approved name in quotes and its repository on the page and in the mail, and no other word of the author's in the mail"
  - "Given the consent page, then no private Scope is ticked before the Owner ticks it"
  - "Given a form that names both the agents' choice and an added Motif's Scope, then the Grant never holds that Scope"
  - "Given an update that adds a Scope, when an existing app calls, then it doesn't hold the new Scope"
  - "Given Fermata's storage can't answer, when a token is checked, then the call is refused, never answered without the check"
  - "Given a refresh, when a Motif was removed since, then the new token leaves its Scope out and the Grant lives on"
  - "Given Cadence is asked by Fermata to accept an Installed Scope for a Subject who isn't the Owner, then it refuses the token"
  - "Given a Scope held for an added Motif, when Polyphony ships a built-in Motif with the same id, then the app holds nothing of either until it connects again, whichever of Fermata and Cadence is deployed first"
  - "Given an added Motif on the consent page or the Grants page, then its name is in quotes with its repository beside it, apart from Polyphony's own Motifs"
  - "Given scopes_supported, the 401 challenge and every public page, then none names an added Motif"
  - "Given the site's chat, then it never holds an Installed Scope"
tasks:
  - "PR 1: Cadence accepts Installed Scopes that Fermata names"
  - "PR 2: Fermata keeps, checks and drops them"
  - "PR 3a: the offer, its digest, and the check at release"
  - "PR 3b: the consent page's ticks"
  - "PR 4: the Grants page, runbooks and the live check"
---

## Intent
Approving a Motif lets it exist. It doesn't let every connected app use it. As each app connects, the Owner ticks what that app may read or change, and taking a Motif away takes it from all of them at once.

## Interface
```
Grant     keeps, beside each Installed Scope, the installation id it was given under
Fermata -> Cadence   { subjectId, grantId, scopes, installed: [{ scope, effect }] }   a Scope is in one list, never both
```

## Notes
- **CTR-0011 is the gate** (FU-879): this is the first story after which a token can reach an outside Motif.
- Cadence deploys before Fermata, so PR 1 accepts an answer with or without `installed`.
- D-379 ends a Grant with a Scope that isn't live. For Installed Scopes, D-418 changes that to leaving the Scope out.
- An app has to accept more Scopes than it asked for. Claude Code does, tried on 2026-12-22, also after a refresh. A claude.ai connector can't pass staging's Access, so it is tried only on production: first by REP-0008's test 7, then here once hosting serves these pages.
- A storage fault answers 401 today, which makes a client sign in again. FU-880 fixes that for every token, and this story adds nothing of its own.
- FER-0018 (chosen by the Owner on 2026-12-23, D-443) asks for a code also for "Connect without private features". Whichever lands second makes the change in the code.

- **FER-0017 lands first** (the agents' choice, planned in PR #531). The page asks "Will any of your agents use this app?": yes gives one fixed set, "No, only me" gives what the app asked for. It starts as the Owner picked. This story adds ticks for added Motifs under "No, only me", and nothing to the agents' set. FER-0017 asks nothing of an app that already asks for exactly the agents' set, because both answers give the same. With an added Motif running they no longer do, so this story has the page ask there too. They stay two stories: FER-0017 has a use today and needs no plug-in Motif, while this one waits for CTR-0011 and three stories here.
- Built-in Private Scopes get no ticks: FER-0017 weighed that and chose the fixed set, because one wrong tick could give an agent the power to publish.

## Out of scope
Ticks for built-in Motifs' Scopes (FER-0017 closes FU-326). Words for built-in Scopes (FU-490). Changing an app's ticks without connecting it again. Listing an added Motif's Tools and calling them (hosting).
