#!/usr/bin/env bash
# ACC-0003: the workflow policy's screen-reader rules (D-126, D-128), run by
# the gate's suites step. The scenarios live in the node:test files beside
# this one; this wrapper runs them and fails if any fails.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
cd "$ROOT"
node --test development/scripts/tests/workflow-policy/*.test.mjs
