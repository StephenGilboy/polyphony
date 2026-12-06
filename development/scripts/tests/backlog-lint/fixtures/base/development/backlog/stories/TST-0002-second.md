---
id: TST-0002
context: Contract
epic: TST
title: Second story | with a pipe
type: security
wave: 1
branch: story/TST-0002-second
model_tier: top
human_gate: true
paths:
  - src/contract/**
  - "docs/contract.md"
depends_on: [TST-0001]
decisions: [D-31, D-35]
blocked_by_oq: [OQ-01]
acceptance:
  - "a contract rule holds"
security:
  - "Given an attacker, when they try, then it fails closed"
tasks:
  - "write the rule: then test it"
---

## Intent
A boundary story with every field.
