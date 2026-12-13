---
id: REP-0011
context: Library
epic: REP
title: Audiences - Groups, one-person Audiences, Invites and members, and Forget me
type: edge
wave: null   # after REP-0005
branch: story/REP-0011-audiences-and-invites
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - crates/repertoire-core/**
depends_on: [REP-0005]
decisions: [D-11, D-99, D-345, D-352]
blocked_by_oq: []
acceptance:
  - "Given repertoire:curate, when the Owner creates a Group or a person Audience and makes an Invite, then a single-use code with an expiry is shown once and only its hash is stored"
  - "Given a valid Invite, when a verified Subject calls repertoire.join, then that SubjectId becomes a member and the Invite is spent"
  - "Given a member, when it searches or reads, then it sees the Group's Lessons as well as public ones; a person Audience admits exactly one member"
  - "The Owner lists members (label, joined, last read), removes one, or closes a Group; removal and closing take effect on the next call"
  - "Given a forget request for a Subject (D-99), when received, then its memberships are deleted; unused memberships are removed after the configured period"
security:
  - "Given the Chat Subject, when it calls repertoire.join, then it is refused"
  - "Given a spent, expired or made-up Invite code, when redeemed, then the answer is the same refusal for each, and redemptions are rate-limited per Subject (B24)"
  - "Given a removed member, when its agent searches or reads on the next call, then the Group's Lessons answer as missing"
  - "Given a Group Lesson, when a non-member reads its id, then the answer is the same as for an id that doesn't exist"
  - "Given any write to Groups or members, when made without repertoire:curate or by a Subject that isn't the Owner, then it is refused"
tasks:
  - Groups, Invites (hashed, single use, expiring), memberships; join; the Owner's Group Tools; forget handling
---

## Intent
The Owner can share Lessons with a team or one person without publishing them, and the people let in join by their own action, under their own identity, without Repertoire ever holding their email address.

## Out of scope
Shared Shelves (FU-716). Visitors' proposals (FU-708).
