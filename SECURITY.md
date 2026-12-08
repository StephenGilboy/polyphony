# Security policy

Thank you for taking the time to look. This page says how to tell us about a vulnerability privately and what happens next.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: open the repository's Security tab and choose **Report a vulnerability**, or go straight to [the new advisory form](https://github.com/StephenGilboy/polyphony/security/advisories/new). Only you and the maintainers can see the report.

Please don't report a vulnerability in a public issue, pull request or discussion.

If the **Report a vulnerability** button is missing, open an issue that says only "please enable private vulnerability reporting", with no details, and wait for it to be turned on.

A useful report says what you found, where (a file, a path or an endpoint), how to reproduce it, and what an attacker could do with it.

## Scope

- The code in this repository.
- Polyphony's own paths on its production host (decision D-14 in `requirements/decisions.md` lists them), and the same paths on the staging host once you are past its access layer.
- The deployed Workers' sign-in, OAuth, tokens, Scopes and Scope claims, and Lockdown.
- The CI workflow and the merge gate (`development/scripts/check.sh`), including anything that lets a pull request bypass them.

## Out of scope

- Anything on the production host outside Polyphony's own paths.
- The staging host's access layer itself, and bugs in Cloudflare or GitHub: please report those to the vendor.
- Private Motifs that live in other repositories.
- Volumetric or denial-of-service testing.
- Social engineering of the maintainer or anyone else.
- Findings that need an already compromised device or account.

## Good-faith testing

- Use only your own account and your own sign-in.
- Don't access, change or keep other people's data. If you come across personal data, stop and report what you found.
- No automated flooding, brute forcing or load testing.

We won't take action against anyone who tests in good faith within these lines and reports privately.

## What to expect

We aim to acknowledge a report within 7 days and to share a first assessment within 30 days. Once we confirm a vulnerability, we aim to deploy a fix and publish an advisory as fast as its severity demands, within 90 days at most; if a fix needs longer, we tell you and agree the advisory date with you. These are goals for a one-person project, not guarantees.

There is no bounty. If you'd like, we credit you in the published advisory.

The supported version is `main` and what is deployed from it; there are no other release branches.

## For maintainers: a report that landed in public

If someone reports a vulnerability in a public issue, pull request or discussion:

1. Open a draft advisory from the Security tab with the details, and invite the reporter to it as a collaborator.
2. Hide the details in the public place: edit the text out, then lock the conversation or delete the issue.
3. Treat the text as already disclosed: assume others have read it, and fix it with that urgency.
4. Continue in the draft advisory, using its temporary private fork for the fix, and publish the advisory when the fix is deployed.
