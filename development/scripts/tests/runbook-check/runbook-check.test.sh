#!/usr/bin/env bash
# OPS-0006 scenarios for the runbook check (development/scripts/runbook-check.py).
# Security scenarios first (D-35), then acceptance. Each scenario builds a
# small valid repo (base_tree: every required incident page, a README with the
# incident table, SECURITY.md's goals, a later story, tools.table and a
# package.json), changes one thing, runs the check on it with --root, and
# checks the exit code and that the finding names the file, the line and the
# rule (`<path>:<line>: <rule>: <detail>`), so a refusal for some other reason
# can't pass.
# Needs python3 (3.11+), as the gate does. Usage: runbook-check.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
CHECK="$ROOT/development/scripts/runbook-check.py"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

INC=development/runbooks/incidents
README=development/runbooks/README.md
# The page the marker and command scenarios edit; the base story ABC-0001
# lists it in its paths.
PAGE="$INC/leaked-grant-or-owner-token.md"

KINDS=(
    leaked-cloudflare-or-github-token
    leaked-grant-or-owner-token
    compromised-claim-or-publish-key
    tofu-state-passphrase-lost-or-leaked
    staging-reachable-without-access
    flood-on-antiphon-or-fugue
    model-cost-spike
    vulnerable-dependency
    owner-inbox-or-authenticator-compromised
    security-report
    personal-data-exposed
)

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }

# Scenarios run in a subshell; exit ends only the scenario.
fail() {
    say "FAIL: $*"
    exit 1
}

show() { printf '%s\n' "$1" | sed 's/^/      | /'; }

# The SECURITY.md goals sentence, as the real file words it.
SECURITY_GOALS="We aim to acknowledge a report within 7 days and to share a first assessment within 30 days. Once we confirm a vulnerability, we aim to deploy a fix and publish an advisory as fast as its severity demands, within 90 days at most; if a fix needs longer, we tell you and agree the advisory date with you. These are goals for a one-person project, not guarantees."

# A valid page with the six headings; $2 is extra text for its Contain section.
page() {
    local title="$1" contain="${2:-Contain it.}"
    cat <<EOF
# Runbook: $title

## How you notice

You notice it.

## First five minutes

Act at once.

## Contain

$contain

## Recover

Recover.

## Tell people

Tell people.

## Follow up

Follow up.
EOF
}

# A fresh valid repo; prints its path.
base_tree() {
    local d="$SCRATCH/$1" k
    rm -rf "$d"
    mkdir -p "$d/$INC" "$d/development/scripts/lib" "$d/development/backlog/stories" "$d/development/backlog/pr-notes" "$d/edge"
    printf '# Security policy\n\n## What to expect\n\n%s\n\nThere is no bounty. If you'"'"'d like, we credit you in the published advisory.\n' "$SECURITY_GOALS" >"$d/SECURITY.md"
    printf '# tool platform binary sha256 url\ngitleaks any gitleaks 0 https://example.invalid/gitleaks.tar.gz\n' >"$d/development/scripts/lib/tools.table"
    printf '{\n  "packageManager": "pnpm@10.0.0",\n  "devDependencies": { "wrangler": "4.0.0" }\n}\n' >"$d/edge/package.json"
    printf 'v26.0.0\n' >"$d/.node-version"
    printf '[toolchain]\nchannel = "1.90.0"\n' >"$d/rust-toolchain.toml"
    printf '#!/usr/bin/env bash\necho real\n' >"$d/development/scripts/real.sh"
    cat >"$d/development/backlog/stories/ABC-0001-later.md" <<'EOF'
---
id: ABC-0001
paths:
  - development/runbooks/lockdown.md
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
---

## Intent
Builds the thing the runbook waits for.
EOF
    cat >"$d/development/backlog/stories/XYZ-0002-other.md" <<'EOF'
---
id: XYZ-0002
paths:
  - development/scripts/other/**
---

## Intent
Lists no incident page.
EOF
    {
        printf '# Runbooks\n\n| Incident | Page |\n| --- | --- |\n'
        for k in "${KINDS[@]}"; do printf '| %s | [%s](incidents/%s.md) |\n' "$k" "$k" "$k"; done
    } >"$d/$README"
    for k in "${KINDS[@]}"; do page "$k" >"$d/$INC/$k.md"; done
    page "security report" "Acknowledge within 7 days, first assessment within 30 days, then deploy a fix and publish the advisory within 90 days of confirming it." >"$d/$INC/security-report.md"
    printf '%s' "$d"
}

# Runs the check on a tree; prints its output (stdout and stderr).
run_check() {
    python3 -I "$CHECK" --root "$1" 2>&1
}

# Expects the check to exit 1 with a finding matching each extended regex.
expect_finding() {
    local dir="$1" out rc re
    shift
    out="$(run_check "$dir")" && rc=0 || rc=$?
    if ((rc != 1)); then
        show "$out"
        fail "expected exit 1 (findings), got $rc"
    fi
    for re in "$@"; do
        if ! grep -Eq -- "$re" <<<"$out"; then
            show "$out"
            fail "no finding matches: $re"
        fi
    done
}

# Expects the check to pass.
expect_clean() {
    local out rc
    out="$(run_check "$1")" && rc=0 || rc=$?
    ((rc == 0)) || { show "$out"; fail "expected a clean check, got exit $rc"; }
}

# Writes a page (from stdin) over the given page of a tree.
put() { cat >"$1/$2"; }

# The base page with $2 as its Contain section's body.
put_contain() { page "test" "$2" | put "$1" "$PAGE"; }

# ------------------------------------------------------------------ security

security_given_an_email_an_account_id_or_a_dashboard_url_with_an_id_when_the_gate_runs_then_it_fails() {
    local d hex
    hex="0123456789abcdef0123456789abcdef"
    given "a runbook with an email address in prose"
    d="$(base_tree email)"
    put_contain "$d" "Write to owner@example.com at once."
    when "the gate runs the runbook check"
    then_ "it fails naming the page, the line and the public rule"
    expect_finding "$d" "^$PAGE:13: public: .*email"

    given "an email address inside a code block"
    d="$(base_tree email-code)"
    put_contain "$d" $'```sh\ngit log --author=owner@example.com\n```'
    expect_finding "$d" "^$PAGE:14: public: .*email"

    given "a 32-hex-character account id"
    d="$(base_tree hexid)"
    put_contain "$d" "The account is \`$hex\`."
    expect_finding "$d" "^$PAGE:13: public: .*id"

    given "a dashboard URL with an id in its path"
    d="$(base_tree dash)"
    put_contain "$d" "Owner: open <https://dash.cloudflare.com/${hex:0:20}/workers>."
    expect_finding "$d" "^$PAGE:13: public: .*dashboard URL"
}

security_given_a_money_figure_or_a_bare_limit_figure_in_prose_when_the_gate_runs_then_it_fails() {
    local d text
    for text in $'Spend stays under $50 a day.' 'Spend stays under 50 USD a day.' 'The cap is 1,000 requests.' 'The cap is 5k requests.' 'The limit is 300 per hour.' 'At most 3 Messages.'; do
        given "the prose \"$text\""
        d="$(base_tree "num-$RANDOM")"
        put_contain "$d" "$text"
        when "the gate runs the runbook check"
        then_ "it fails on that line"
        expect_finding "$d" "^$PAGE:13: public: "
    done
    given "a money figure in a code block"
    d="$(base_tree money-code)"
    put_contain "$d" $'```sh\ngit log --grep "EUR 20"\n```'
    expect_finding "$d" "^$PAGE:14: public: .*money"
}

security_given_durations_versions_ids_and_names_with_digits_when_the_gate_runs_then_they_pass() {
    local d
    given "prose with durations, versions, decision, story and follow-up ids, an HTTP status, a cited standard and names that hold digits"
    d="$(base_tree allowed)"
    put_contain "$d" "$(cat <<'EOF'
1. Within 7 days, then the 90-day goal (D-190, FU-310, OQ-14, ABC-0001).
2. NIST SP 800-61 Rev. 3 says so; version 1.0.157 and v2.3.4 are fixed.
3. A token disabled with HTTP 409 is rolled; Ed25519, R2, D1 and sha256 are names.
4. Numbers in code are not prose: `git log -n 30` and `development/scripts/real.sh`.

```sh
git log -n 500
```
EOF
)"
    when "the gate runs the runbook check"
    then_ "it passes"
    expect_clean "$d"
}

security_given_a_step_that_changes_cloudflare_or_github_without_an_owner_label_when_the_gate_runs_then_it_fails() {
    local d cmd
    for cmd in 'wrangler secret put X' 'tofu -chdir=infra apply' 'gh api -X POST repos/o/r/x' 'gh api repos/o/r/x -f a=b' 'gh api --method DELETE repos/o/r/x' 'gh secret set X'; do
        given "a sh block running \`$cmd\` with no Owner: label"
        d="$(base_tree "owner-$RANDOM")"
        put_contain "$d" "Do this:"$'\n\n```sh\n'"$cmd"$'\n```'
        when "the gate runs the runbook check"
        then_ "it fails on the command's line"
        expect_finding "$d" "^$PAGE:16: owner: "
    done

    given "a read-only gh api call (-X GET with fields) with no label"
    d="$(base_tree owner-get)"
    put_contain "$d" $'```sh\ngh api -X GET repos/o/r/x -f per_page=a\n```'
    then_ "it passes"
    expect_clean "$d"

    given "a prose line that says to use the dashboard"
    d="$(base_tree owner-dash)"
    put_contain "$d" "Roll the token in the dashboard."
    expect_finding "$d" "^$PAGE:13: owner: "
    given "the same line starting with Owner:"
    d="$(base_tree owner-dash-ok)"
    put_contain "$d" "Owner: roll the token in the dashboard."
    expect_clean "$d"
}

security_given_an_owner_label_when_the_gate_reads_where_it_sits_then_only_the_line_just_above_a_block_in_its_section_counts() {
    local d out
    given "Owner: directly above the block, with blank lines between"
    d="$(base_tree lbl-above)"
    put_contain "$d" $'Owner: set it.\n\n\n```sh\nwrangler secret put X\n```'
    when "the gate runs the runbook check"
    then_ "it passes"
    expect_clean "$d"

    given "a list item '- Owner:' and a numbered '1. Owner:' label"
    d="$(base_tree lbl-list)"
    put_contain "$d" $'- Owner: set it.\n\n  ```sh\n  wrangler secret put X\n  ```\n\n1. Owner: and this.\n\n   ```sh\n   wrangler secret put Y\n   ```'
    expect_clean "$d"

    given "the label in an earlier section"
    d="$(base_tree lbl-section)"
    page "test" $'```sh\nwrangler secret put X\n```' | python3 -I -c 'import sys; s=sys.stdin.read(); sys.stdout.write(s.replace("Act at once.", "Owner: act at once."))' | put "$d" "$PAGE"
    expect_finding "$d" "^$PAGE:14: owner: "

    given "the label separated from the block by prose"
    d="$(base_tree lbl-prose)"
    put_contain "$d" $'Owner: set it.\nThen check it.\n\n```sh\nwrangler secret put X\n```'
    expect_finding "$d" "^$PAGE:17: owner: "

    given "the label separated from the block by another block"
    d="$(base_tree lbl-block)"
    put_contain "$d" $'Owner: set it.\n\n```sh\ngit status\n```\n\n```sh\nwrangler secret put X\n```'
    expect_finding "$d" "^$PAGE:20: owner: "

    given "Owner: written inside the fence"
    d="$(base_tree lbl-fence)"
    put_contain "$d" $'```sh\n# Owner: set it\nwrangler secret put X\n```'
    expect_finding "$d" "^$PAGE:15: owner: "

    given "one label followed by two blocks"
    d="$(base_tree lbl-two)"
    put_contain "$d" $'Owner: set them.\n\n```sh\nwrangler secret put X\n```\n\n```sh\nwrangler secret put Y\n```'
    then_ "only the first block is covered"
    out="$(run_check "$d")" && fail "expected a finding" || true
    grep -Eq "^$PAGE:20: owner: " <<<"$out" || { show "$out"; fail "the second block wasn't refused"; }
    if grep -Eq "^$PAGE:16: owner: " <<<"$out"; then show "$out"; fail "the first block was refused"; fi
}

security_given_a_runbook_names_a_tool_the_repo_doesnt_have_or_pin_when_the_gate_runs_then_it_fails() {
    local d
    given "a sh block that runs foo-cli"
    d="$(base_tree tool)"
    put_contain "$d" $'```sh\nfoo-cli login\n```'
    when "the gate runs the runbook check"
    then_ "it fails naming the tool"
    expect_finding "$d" "^$PAGE:14: command: .*foo-cli"

    given "a VAR=value prefix in front of an unknown tool"
    d="$(base_tree tool-env)"
    put_contain "$d" $'```sh\nFOO=1 foo-cli login\n```'
    expect_finding "$d" "^$PAGE:14: command: .*foo-cli"

    given "pinned tools, a package dependency, git and gh"
    d="$(base_tree tool-ok)"
    put_contain "$d" $'```sh\ngitleaks version\ngit status\ngh pr list\nnode --version\npnpm --version\ncargo --version\nGIT_PAGER=cat git log\n```\n\nOwner: then\n\n```sh\nwrangler whoami\n```'
    then_ "it passes"
    expect_clean "$d"
}

security_given_staging_is_found_open_when_the_owner_reads_its_runbook_then_it_counts_on_access_alone_while_fu_152_is_open() {
    local page="$ROOT/$INC/staging-reachable-without-access.md" row
    given "FU-152 (each staging Worker checks the Access JWT itself)"
    # FU-152's status, from its own file (PLAT-0011).
    row="$(cat "$ROOT"/development/backlog/followups/FU-0152-*.md 2>/dev/null | grep -E '^status: ')" || fail "no FU-152 file under development/backlog/followups/"
    if [[ "$row" != 'status: "open'* ]]; then
        then_ "it is closed, so the Workers check the JWT; nothing to hold the page to"
        return 0
    fi
    when "it is still open and the Owner reads the staging runbook"
    then_ "the page names FU-152, says Access is the only guard, and never says a Worker already checks the JWT"
    grep -q 'FU-152' "$page" || fail "the page doesn't name FU-152"
    grep -Eqi 'Access is the only guard' "$page" || fail "the page doesn't say Access is the only guard"
    if grep -Eni '(already|also) checks? .*Cf-Access-Jwt-Assertion|Cf-Access-Jwt-Assertion.*(already|also) check' "$page"; then
        fail "the page counts on a Worker JWT check that doesn't exist yet"
    fi
}

# ---------------------------------------------------------------- acceptance

given_the_incident_list_when_the_gate_runs_then_each_kind_has_one_page_with_a_row() {
    local d
    given "a required kind whose row is gone"
    d="$(base_tree list-row)"
    grep -v 'model-cost-spike' "$d/$README" >"$d/x" && mv "$d/x" "$d/$README"
    when "the gate runs the runbook check"
    then_ "it fails naming the kind"
    expect_finding "$d" "^$README:[0-9]+: list: .*model-cost-spike"

    given "a row whose page doesn't exist"
    d="$(base_tree list-page)"
    rm "$d/$INC/model-cost-spike.md"
    expect_finding "$d" "^$README:[0-9]+: list: .*model-cost-spike"

    given "a page with no row"
    d="$(base_tree list-orphan)"
    page "extra" >"$d/$INC/extra.md"
    expect_finding "$d" "^$INC/extra.md:1: list: "

    given "each required kind in turn with its row and page gone"
    then_ "it fails naming that kind, so no kind can drop out of the check's list"
    for k in "${KINDS[@]}"; do
        d="$(base_tree "list-kind-$k")"
        grep -v "incidents/$k\.md" "$d/$README" >"$d/x" && mv "$d/x" "$d/$README"
        rm "$d/$INC/$k.md"
        expect_finding "$d" "^$README:[0-9]+: list: .*$k"
        rm -rf "$d"
    done

    given "the base tree"
    d="$(base_tree list-ok)"
    then_ "it passes"
    expect_clean "$d"
}

given_a_runbook_when_the_gate_runs_then_it_has_exactly_the_six_headings_in_order_each_with_text() {
    local d
    given "a page without its Tell people heading"
    d="$(base_tree head-missing)"
    page "t" | grep -v '^## Tell people$' | put "$d" "$PAGE"
    when "the gate runs the runbook check"
    then_ "it fails naming the heading"
    expect_finding "$d" "^$PAGE:[0-9]+: headings: .*Tell people"

    given "a page with Recover before Contain"
    d="$(base_tree head-order)"
    page "t" | sed -e 's/^## Contain$/## TMP/' -e 's/^## Recover$/## Contain/' -e 's/^## TMP$/## Recover/' | put "$d" "$PAGE"
    expect_finding "$d" "^$PAGE:[0-9]+: headings: "

    given "a page with an empty Follow up"
    d="$(base_tree head-empty)"
    page "t" | sed '$d' | put "$d" "$PAGE"
    expect_finding "$d" "^$PAGE:[0-9]+: headings: .*Follow up"

    given "a page with a seventh heading"
    d="$(base_tree head-extra)"
    { page "t"; printf '\n## Notes\n\nMore.\n'; } | put "$d" "$PAGE"
    expect_finding "$d" "^$PAGE:[0-9]+: headings: .*Notes"
}

given_a_runbook_names_a_command_or_script_when_the_gate_runs_then_it_exists_or_is_marked_planned() {
    local d
    given "a script and a path that exist"
    d="$(base_tree cmd-ok)"
    put_contain "$d" $'Run `development/scripts/real.sh --now` and read `development/runbooks/README.md`.\n\n```sh\ndevelopment/scripts/real.sh --now\n./development/scripts/real.sh\n```\n\nSee [the README](../README.md).'
    when "the gate runs the runbook check"
    then_ "it passes"
    expect_clean "$d"

    given "a missing script named in prose"
    d="$(base_tree cmd-missing)"
    put_contain "$d" $'Run `development/scripts/gone.sh`.'
    then_ "it fails naming the path"
    expect_finding "$d" "^$PAGE:13: command: .*development/scripts/gone.sh"

    given "a missing script run in a sh block"
    d="$(base_tree cmd-missing-sh)"
    put_contain "$d" $'```sh\ndevelopment/scripts/gone.sh --now\n```'
    expect_finding "$d" "^$PAGE:14: command: .*development/scripts/gone.sh"

    given "a relative link to a missing file"
    d="$(base_tree cmd-link)"
    put_contain "$d" 'See [lockdown](../lockdown.md).'
    expect_finding "$d" "^$PAGE:13: command: .*lockdown.md"

    given "the missing path marked as planned by a story that lists this page"
    d="$(base_tree cmd-planned)"
    put_contain "$d" $'Follow `development/runbooks/lockdown.md` (planned: ABC-0001).\n\n```sh\ndevelopment/scripts/gone.sh  # (planned: ABC-0001)\n```'
    then_ "it passes"
    expect_clean "$d"
}

given_a_planned_marker_when_its_story_has_merged_or_is_wrong_then_the_gate_refuses_it() {
    local d
    given "a marker whose story has PR notes (it merged, or is finishing)"
    d="$(base_tree mk-merged)"
    put_contain "$d" $'Follow `development/runbooks/lockdown.md` (planned: ABC-0001).'
    printf '## What was built\n' >"$d/development/backlog/pr-notes/ABC-0001.md"
    when "the gate runs the runbook check"
    then_ "the marker is refused, so that story must finish the page"
    expect_finding "$d" "^$PAGE:13: marker: .*ABC-0001"

    given "a marker on a path that now exists"
    d="$(base_tree mk-stale)"
    put_contain "$d" $'Follow `development/runbooks/lockdown.md` (planned: ABC-0001).'
    printf '# Lockdown\n' >"$d/development/runbooks/lockdown.md"
    expect_finding "$d" "^$PAGE:13: marker: .*exists"

    given "a marker naming a story that doesn't exist"
    d="$(base_tree mk-unknown)"
    put_contain "$d" $'Follow `development/runbooks/lockdown.md` (planned: ZZZ-0009).'
    expect_finding "$d" "^$PAGE:13: marker: .*ZZZ-0009"

    given "a marker naming a story whose paths don't cover the page"
    d="$(base_tree mk-paths)"
    put_contain "$d" $'Follow `development/runbooks/lockdown.md` (planned: XYZ-0002).'
    expect_finding "$d" "^$PAGE:13: marker: .*XYZ-0002.*paths"
}

given_a_security_report_when_the_owner_follows_the_disclosure_runbook_then_its_times_match_security_md() {
    local d s="$INC/security-report.md"
    given "the disclosure page and SECURITY.md with the same three goals"
    d="$(base_tree disc-ok)"
    when "the gate runs the runbook check"
    then_ "it passes"
    expect_clean "$d"

    given "the page acknowledging within a different time"
    d="$(base_tree disc-ack)"
    page "security report" "Acknowledge within 3 days, first assessment within 30 days, then deploy a fix and publish the advisory within 90 days of confirming it." | put "$d" "$s"
    expect_finding "$d" "^$s:[0-9]+: disclosure: .*acknowledge"

    given "the page without the fix goal"
    d="$(base_tree disc-nofix)"
    page "security report" "Acknowledge within 7 days, first assessment within 30 days." | put "$d" "$s"
    expect_finding "$d" "^$s:[0-9]+: disclosure: .*fix"

    given "the page stating a time SECURITY.md doesn't"
    d="$(base_tree disc-extra)"
    page "security report" "Acknowledge within 7 days, first assessment within 30 days, then deploy a fix and publish the advisory within 90 days of confirming it. Patch staging within 14 days." | put "$d" "$s"
    expect_finding "$d" "^$s:[0-9]+: disclosure: .*14"

    given "SECURITY.md without a fix goal"
    d="$(base_tree disc-secnofix)"
    printf '# Security policy\n\nWe aim to acknowledge a report within 7 days and to share a first assessment within 30 days.\n' >"$d/SECURITY.md"
    expect_finding "$d" "^SECURITY.md:[0-9]+: disclosure: .*fix"

    given "both saying there is no fixed target for a fix"
    d="$(base_tree disc-none)"
    printf '# Security policy\n\nWe aim to acknowledge a report within 7 days and to share a first assessment within 30 days. There is no fixed target for a fix.\n' >"$d/SECURITY.md"
    page "security report" "Acknowledge within 7 days, first assessment within 30 days. There is no fixed target for a fix." | put "$d" "$s"
    expect_clean "$d"

    given "SECURITY.md stating a fix time and also no fixed target"
    d="$(base_tree disc-both)"
    printf '# Security policy\n\n%s There is no fixed target for a fix.\n' "$SECURITY_GOALS" >"$d/SECURITY.md"
    expect_finding "$d" "^SECURITY.md:[0-9]+: disclosure: .*both"

    given "only SECURITY.md saying there is no fixed target"
    d="$(base_tree disc-none-page)"
    printf '# Security policy\n\nWe aim to acknowledge a report within 7 days and to share a first assessment within 30 days. There is no fixed target for a fix.\n' >"$d/SECURITY.md"
    expect_finding "$d" "^$s:[0-9]+: disclosure: "

    given "the real SECURITY.md sentence"
    then_ "the check reads all three goals from it"
    out="$(python3 -I "$CHECK" --goals "$ROOT/SECURITY.md")" || { show "$out"; fail "the goals couldn't be read"; }
    [[ "$out" == "acknowledge 7"$'\n'"assessment 30"$'\n'"fix 90" ]] || { show "$out"; fail "unexpected goals"; }
}

given_two_stories_finish_the_same_incident_page_when_neither_depends_on_the_other_then_the_gate_refuses_them() {
    local d st=development/backlog/stories
    given "a second story that lists the page ABC-0001 lists, with no depends_on between them"
    d="$(base_tree order-none)"
    printf -- '---\nid: DEF-0003\npaths:\n  - %s\ndepends_on: [XYZ-0002]\n---\n' "$PAGE" >"$d/$st/DEF-0003-also.md"
    when "the gate runs the runbook check"
    then_ "it fails naming both stories and the page, at the later story's depends_on line"
    expect_finding "$d" "^$st/DEF-0003-also.md:5: order: ABC-0001 and DEF-0003 .*$PAGE"

    given "the same, but the page reached through a glob"
    d="$(base_tree order-glob)"
    printf -- '---\nid: DEF-0003\npaths:\n  - development/runbooks/incidents/**\n---\n' >"$d/$st/DEF-0003-also.md"
    expect_finding "$d" "^$st/DEF-0003-also.md:1: order: ABC-0001 and DEF-0003 "

    given "the second story depending on ABC-0001"
    d="$(base_tree order-direct)"
    printf -- '---\nid: DEF-0003\npaths:\n  - %s\ndepends_on: [XYZ-0002, ABC-0001]\n---\n' "$PAGE" >"$d/$st/DEF-0003-also.md"
    then_ "it passes"
    expect_clean "$d"

    given "the second story depending on ABC-0001 only through another story"
    d="$(base_tree order-transitive)"
    printf -- '---\nid: DEF-0003\npaths:\n  - %s\ndepends_on: [XYZ-0002]\n---\n' "$PAGE" >"$d/$st/DEF-0003-also.md"
    sed -i 's/^paths:$/depends_on: [ABC-0001]\npaths:/' "$d/$st/XYZ-0002-other.md"
    then_ "it passes"
    expect_clean "$d"
}

given_the_committed_runbooks_when_the_gate_runs_then_they_pass_and_a_broken_one_fails_the_backlog_step() {
    local out ws
    given "the repo as committed"
    when "the runbook check runs on it"
    then_ "it passes"
    out="$(python3 -I "$CHECK" 2>&1)" || { show "$out"; fail "the committed runbooks fail the check"; }

    given "a copy of the repo with a runbook that names a missing script"
    ws="$SCRATCH/repo"
    mkdir -p "$ws"
    (cd "$ROOT" && git ls-files -z | tar --null --ignore-failed-read -T - -cf - 2>/dev/null) | tar -xf - -C "$ws"
    printf $'\nRun `development/scripts/gone.sh`.\n' >>"$ws/$INC/model-cost-spike.md"
    when "check.sh runs its backlog step"
    out="$(cd "$ws" && development/scripts/check.sh --only backlog 2>&1)" && fail "the backlog step passed" || true
    then_ "the step fails on the runbook finding"
    grep -Eq "^$INC/model-cost-spike.md:[0-9]+: command: " <<<"$out" || { show "$out"; fail "no runbook finding"; }
    grep -q 'gate failed at: backlog' <<<"$out" || { show "$out"; fail "the backlog step didn't fail"; }
}

given_an_alert_in_infra_when_the_gate_runs_then_the_alerts_runbook_has_a_section_naming_it() {
    local d
    given "an infra module that makes two alert types, and an alerts page whose sections name both"
    d="$(base_tree alerts-ok)"
    mkdir -p "$d/infra/modules/watch"
    printf 'resource "x" "a" {\n  alert_type  = "billing_budget_alert"\n}\n\nresource "x" "b" {\n  alert_type = "workers_observability_real_time_issue"\n}\n' >"$d/infra/modules/watch/main.tf"
    cat >"$d/development/runbooks/alerts.md" <<'MD'
# Alerts

## Spend

Alert type: `billing_budget_alert`.

## Errors

Alert type: `workers_observability_real_time_issue`.
MD
    when "the gate runs the runbook check"
    then_ "it passes"
    expect_clean "$d"

    given "the same module, and an alerts page with no section for the errors alert"
    d="$(base_tree alerts-missing)"
    mkdir -p "$d/infra/modules/watch"
    printf 'resource "x" "a" {\n  alert_type  = "billing_budget_alert"\n}\n\nresource "x" "b" {\n  alert_type = "workers_observability_real_time_issue"\n}\n' >"$d/infra/modules/watch/main.tf"
    cat >"$d/development/runbooks/alerts.md" <<'MD'
# Alerts

workers_observability_real_time_issue is mentioned before any section.

## Spend

Alert type: `billing_budget_alert`.
MD
    then_ "it fails at the module line naming the missing alert type, and only that one"
    expect_finding "$d" "^infra/modules/watch/main.tf:6: alerts: alert type workers_observability_real_time_issue "
    if grep -q "billing_budget_alert" <<<"$(run_check "$d")"; then fail "the named alert was reported"; fi

    given "an alert type and no alerts page at all"
    d="$(base_tree alerts-no-page)"
    mkdir -p "$d/infra/modules/watch"
    printf 'resource "x" "a" {\n  alert_type = "billing_budget_alert"\n}\n' >"$d/infra/modules/watch/main.tf"
    then_ "it fails naming the alert type"
    expect_finding "$d" "^infra/modules/watch/main.tf:2: alerts: alert type billing_budget_alert "
}

scenarios=(
    security_given_an_email_an_account_id_or_a_dashboard_url_with_an_id_when_the_gate_runs_then_it_fails
    security_given_a_money_figure_or_a_bare_limit_figure_in_prose_when_the_gate_runs_then_it_fails
    security_given_durations_versions_ids_and_names_with_digits_when_the_gate_runs_then_they_pass
    security_given_a_step_that_changes_cloudflare_or_github_without_an_owner_label_when_the_gate_runs_then_it_fails
    security_given_an_owner_label_when_the_gate_reads_where_it_sits_then_only_the_line_just_above_a_block_in_its_section_counts
    security_given_a_runbook_names_a_tool_the_repo_doesnt_have_or_pin_when_the_gate_runs_then_it_fails
    security_given_staging_is_found_open_when_the_owner_reads_its_runbook_then_it_counts_on_access_alone_while_fu_152_is_open
    given_the_incident_list_when_the_gate_runs_then_each_kind_has_one_page_with_a_row
    given_a_runbook_when_the_gate_runs_then_it_has_exactly_the_six_headings_in_order_each_with_text
    given_a_runbook_names_a_command_or_script_when_the_gate_runs_then_it_exists_or_is_marked_planned
    given_a_planned_marker_when_its_story_has_merged_or_is_wrong_then_the_gate_refuses_it
    given_a_security_report_when_the_owner_follows_the_disclosure_runbook_then_its_times_match_security_md
    given_two_stories_finish_the_same_incident_page_when_neither_depends_on_the_other_then_the_gate_refuses_them
    given_the_committed_runbooks_when_the_gate_runs_then_they_pass_and_a_broken_one_fails_the_backlog_step
    given_an_alert_in_infra_when_the_gate_runs_then_the_alerts_runbook_has_a_section_naming_it
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    # A subshell outside any `if`, so set -e really stops a scenario at its
    # first failing command (inside an `if` condition it would be ignored).
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    find "$SCRATCH" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    if ((rc == 0)); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done

echo
echo "runbook-check: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
