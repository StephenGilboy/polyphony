---
id: REP-0011
context: Library
epic: REP
title: Audiences - Groups, one-person Audiences, Invites and members, and Forget me
type: edge
wave: null   # after REP-0004 and REP-0022 (Owner-only first version, 2026-12-20)
branch: story/REP-0011-audiences-and-invites
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - crates/repertoire-core/**
depends_on: [REP-0004, REP-0022]
decisions: [D-11, D-91, D-99, D-345, D-352]
blocked_by_oq: []
acceptance:
  - "Given repertoire:curate, when the Owner creates a Group or a person Audience and makes an Invite, then a single-use code of at least 128 random bits with an expiry is shown once and only its hash is stored"
  - "Given a valid Invite, when a verified Subject with repertoire:join calls repertoire.join, then that SubjectId becomes a member and the Invite is spent"
  - "Given a member, when it searches or reads, then it sees the Group's Lessons as well as public ones; a person Audience admits exactly one member"
  - "The Owner lists members (label, joined, last read, updated at most daily), removes one, or closes a Group; removal and closing take effect on the next call, and closing deletes memberships and spends open Invites"
  - "repertoire.audience_set accepts group and person Audiences; moving a Lesson from one Group or person to another is widening and asks the Owner to confirm the exact text again"
  - "The plan decides whether a repertoire:join Grant made before repertoire.join existed needs fresh consent (D-379)"
  - "Given REP-0008's step 1 Grant, when repertoire.join is first served on production, then it has been revoked first, checked on the Grants page, or was never made"
  - "invite, member_remove, group_close and audience_set are written to the Audit log"
  - "Given a forget request for a Subject signed by Fermata (D-99, FU-093, FU-717), when received, then its memberships are deleted; unused memberships are removed after the configured period"
security:
  - "Given the chat model Scope set, when its Tools are listed, then repertoire.join is not among them; and given the Chat Subject reaching join any other way, then it is refused"
  - "Given an unsigned, expired, replayed or wrongly signed forget request, when received, then it is refused and nothing is deleted"
  - "Given a spent, expired or made-up Invite code, when redeemed, then the answer is the same refusal for each, and redemptions are rate-limited per Subject, per Invite and overall (B24)"
  - "Given a removed member, when its agent searches or reads on the next call, then the Group's Lessons answer as missing"
  - "Given a Group Lesson, when a non-member reads its id, then the answer is the same as for an id that doesn't exist"
  - "Given any write to Groups or members, when made without repertoire:curate or by a Subject that isn't the Owner, then it is refused"
tasks:
  - Groups, Invites (hashed, single use, expiring), memberships; join; the Owner's Group Tools; forget handling
---

## Intent
The Owner can share Lessons with a team or one person without publishing them, and the people let in join by their own action, under their own identity, without Repertoire ever holding their email address.

**Source labels (REP-0020, D-450).** Making a Lesson public asks for a separate box when its Source label is on no public Lesson yet. A Group or one person as Audience needs the same: an Owner-only label must not reach them without it. The same goes for an Evidence site (REP-0021, D-451).

## Out of scope
Shared Shelves (FU-716). Visitors' proposals (FU-708).
