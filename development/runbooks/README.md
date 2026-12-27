# Runbooks

A runbook is a short page you follow when something happens, instead of improvising. The incident pages below are for when something goes wrong: a token or key loose, a flood, a bill climbing, a security report. They are public, so they hold no secret, account id, email address or limit figure: a limit is "the configured limit", and the figures live in config (D-104).

## The incident pages

Each page has the same six headings, in this order: **How you notice**, **First five minutes**, **Contain**, **Recover**, **Tell people**, **Follow up**. "Follow up" always ends in the repo: a follow-up, a story, or a row in `development/threat-model.md` or `development/review/abuse-cases.md` (NIST SP 800-61 Rev. 3: lessons learned feed back into the next round).

| Incident | Page |
| --- | --- |
| A Cloudflare or GitHub token leaked | [leaked-cloudflare-or-github-token](incidents/leaked-cloudflare-or-github-token.md) |
| A Grant's token or the Owner's token leaked | [leaked-grant-or-owner-token](incidents/leaked-grant-or-owner-token.md) |
| Cadence's claim signing key or a publish key compromised | [compromised-claim-or-publish-key](incidents/compromised-claim-or-publish-key.md) |
| An OpenTofu state passphrase lost or leaked | [tofu-state-passphrase-lost-or-leaked](incidents/tofu-state-passphrase-lost-or-leaked.md) |
| Staging found reachable without Access | [staging-reachable-without-access](incidents/staging-reachable-without-access.md) |
| Spam or a flood on Antiphon or Fugue | [flood-on-antiphon-or-fugue](incidents/flood-on-antiphon-or-fugue.md) |
| The chat's or another model caller's cost spikes | [model-cost-spike](incidents/model-cost-spike.md) |
| A dependency has a published advisory | [vulnerable-dependency](incidents/vulnerable-dependency.md) |
| The Owner's inbox or authenticator compromised | [owner-inbox-or-authenticator-compromised](incidents/owner-inbox-or-authenticator-compromised.md) |
| A security report arrives | [security-report](incidents/security-report.md) |
| Visitors' personal data exposed | [personal-data-exposed](incidents/personal-data-exposed.md) |

A leaked pepper (D-142) has no page yet; FU-312 adds it.

## Rules the gate checks

`development/scripts/runbook-check.py` runs in the gate's `backlog` step and refuses:

- a kind above without a page, a page without a row, or a page without exactly the six headings, each with text;
- a command, script or repo path that the repo doesn't have, unless its line says `(planned: <story id>)`. Commands are repo scripts or tools the repo pins (`development/scripts/lib/tools.table`, a `package.json` dependency, `node`, `pnpm`, `cargo`), plus `git` and `gh`; nothing else, so no page names a personal tool;
- a planned marker whose story doesn't exist, doesn't list the page in its `paths:`, already has PR notes (`development/backlog/pr-notes/<ID>.md`), or marks something that now exists. So the story that builds the command must finish the page before it can merge;
- a `wrangler` call, a `tofu ... apply`, or a `gh` call that writes, unless the line just above its code block (blank lines aside, in the same section, outside any code block) starts with `Owner:`; and a line that sends you to a dashboard unless it starts with `Owner:`;
- an email address, an account or zone id (thirty-two hex characters), a dashboard URL with an id, a money figure, or a bare number in prose (ids, durations, versions and HTTP statuses are fine);
- two stories whose `paths:` list the same incident page without one depending on the other (directly or through other stories), so they can never be built at once;
- disclosure times on the security-report page that differ from `SECURITY.md`'s (D-190).

## Owner steps

A step marked `Owner:` is Stephen's alone (D-20, D-47): agents never run it, never change Cloudflare or GitHub settings, and never use a dashboard. One page says when an agent may: [switching a Motif](motif-switch.md). An agent helping in an incident reads, drafts PRs and follow-ups, and tells the Owner what to run. The check sees tool names only, so a repo script that writes to Cloudflare or GitHub (`development/scripts/bootstrap/bootstrap.sh`, and the rotation scripts OPS-0001 and OPS-0007 add) goes under `Owner:` too; review catches a miss.

Rotate before you clean: a leaked value is replaced first, and history is never rewritten or force-pushed to hide it; once public, assume it was copied.

## Other runbooks

- [Lockdown](lockdown.md): the panic button. Start with its terminal command, which needs no authenticator or backup code.
- [Switching one Motif off or on](motif-switch.md): when one Motif is abused or misbehaves and the rest is fine.
- [The bootstrap](bootstrap.md): Stephen's one local command, and `--rotate` for tokens, environment secrets and the Owner's TOTP secret.
- [Deploying](deploy.md): the pipeline, approving production, a refused promotion.
- [The home page](home-page.md): turning composed pages on, the first home Page, changing or taking back its words, and undoing a release.
- [A short public test](public-test.md): what to try first, what to ask Stephen, and opening and closing a temporary public address.
- [Staging behind Access](staging-access.md): reading, rotating and renewing the Access service tokens, and a leaked one.
- [Rotating secrets](secret-rotation.md): staging's state passphrase and read-only state credential; OPS-0007 adds the rest.
- [Alerts](alerts.md): what each alert means, its first three checks, and how to change where alerts go or the spend threshold.
- [Restoring data](restore.md): what can be brought back today, store by store; OPS-0005 adds the nightly copies.
- [The restore drill](restore-drill.md): opening production's newest copies on the Owner's own machine and rebuilding the site from them, to prove that they work.
- [The merge lane](merge-lane.md): how a PR gets in line to merge, running the lane, and a red `main`.
- [The local gate](local-gate.md): running the gate in your own session under its watchdog, a stalled or dead run, and the lines for the PR notes.

Later stories add their own: claim key rotation (OPS-0001) and secret rotation (OPS-0007). Each is linked from the incident pages that need it, marked planned until it exists.
