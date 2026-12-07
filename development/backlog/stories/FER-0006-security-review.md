---
id: FER-0006
context: Access
epic: FER
title: Security review of Fermata and Cadence before the first production deploy, with an attack pass on staging
type: security
wave: null   # after the FER and CAD stories it reviews, and OPS-0003
branch: story/FER-0006-security-review
model_tier: top
paths:
  - development/security/reviews/FER-0006.md
  - development/live/attacks/**
  - development/backlog/followups.md
depends_on: [CAD-0004, FER-0005, FER-0007, FER-0008, FER-0009, FER-0010, OPS-0003]
decisions: [D-08, D-09, D-10, D-34, D-35, D-36, D-37, D-39, D-42, D-46, D-47]
blocked_by_oq: []
acceptance:
  - "a top-tier reviewer who wrote none of the code walks the MCP specification's security considerations against Fermata and Cadence: token audience, token passthrough, confused deputy, open redirect, mix-up, Client ID Metadata Document SSRF, session hijacking, and scope minimisation"
  - "the review walks development/threat-model.md's B1, B2, B4 and B7 and development/review/abuse-cases.md against the deployed design, and records each family as covered (with the test that covers it) or a finding"
  - "an attack pass runs against staging with OPS-0003's live suite, plus any scenario the review adds, through Access with the CI service token"
  - "every finding becomes a follow-up or a story, with severity; any high-severity finding blocks CAD-0005 until it is fixed"
  - "the review's sources are recorded with dates (D-42)"
security:
  - "Given the attack pass, then it uses only staging, synthetic Subjects and the flows real clients use; no production credential is ever used"
  - "Given the review's written output, then it holds no token, key, email or limit number"
tasks:
  - research refresh (D-42) and the review document
  - new live attack scenarios beside OPS-0003's suite
  - follow-ups for findings
---

## Intent
Before anyone outside can connect, someone who didn't build the access path tries to break it, on paper and against staging, so the first production deploy (CAD-0005) goes out with known findings closed.

## Out of scope
Fixing findings (each becomes its own follow-up or story). The production deploy (CAD-0005).
