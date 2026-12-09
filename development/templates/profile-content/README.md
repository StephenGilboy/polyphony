# The Profile's content source: template

TON-0003 (D-48, D-51, D-231..D-233). Tonic answers questions about Stephen's
work from one Profile document. The document lives in a **private** content
source, never in Polyphony; this folder is the public template for it. The
content source is not named anywhere in Polyphony.

What's here:

- `profile.json`: an empty document skeleton. The parser refuses it until it
  is filled in. `synthetic` stays `false`: staging and production refuse a
  synthetic document.
- `workflow.yml`: the workflow to copy to `.github/workflows/publish.yml`.
- This README, with the checklist Stephen reviews against.

## The human steps

1. Create the private content source on GitHub, with `profile.json` and the
   workflow. Set the `ref:` of each Polyphony checkout to the full commit
   SHA of Polyphony you reviewed (the zeros are a placeholder).
2. Put `content_source` (`owner/name`) in the bootstrap's local config file
   (outside any repo) and run Polyphony's bootstrap
   (`development/runbooks/bootstrap.md`). It makes the `staging` and
   `production` environments here (main only; production waits for Stephen,
   with prevent self-review on), each environment's publish key and KV
   token, and writes them in. It prints key ids only; nobody sees a private
   key.

## What each job may hold

| Job | Runs on | Environment | Holds |
| --- | --- | --- | --- |
| `validate` | pull requests | none | nothing: it runs `--check` only |
| `staging` | a push to main, or a manual run | `staging` | staging's publish key and KV token, in the publish step only |
| `production` | a manual run, after Stephen approves | `production` | production's publish key and KV token, and staging's public key set |

No job installs anything: Polyphony is checked out at a full commit SHA and
its publish command runs with plain `node` (D-233). Secrets are given to the
one step that publishes, never to the job.

## Publishing

- **A change:** open a pull request (it validates), merge it (staging
  publishes it; the log shows what changed and which sources each change
  cites), then run the workflow by hand with `production` and `publish`.
  Production takes only the version staging serves.
- **Roll back:** run with `rollback` and the version. Only the pointer moves.
  A version signed with a retired key can't be rolled back to: publish the
  document again.
- **Withdraw:** run with `withdraw` and the version. The current version
  can't be withdrawn.
- **Rotate the key:** after `bootstrap --rotate tonic-publish:<env>`, run
  with `rotate-key` in that environment, then deploy Polyphony. Between
  staging's key rotation and staging's `rotate-key`, a production publish
  refuses: that is expected.
- **Prune** runs after every publish; versions that stopped being current 90
  days ago are deleted. `prune` runs it on its own.
- A 401 or 403 from the KV API means the KV token expired or was revoked:
  run `bootstrap --rotate polyphony-tonic-publish-<env>`.

## The D-51 checklist

Work through it before approving a production publish. The parser and its
nets catch e-mail addresses, phone numbers and secret-shaped strings; they
can't recognise a person or an internal name. This review is the boundary.

- [ ] No other people: no managers, colleagues, clients, family or friends,
      by name or by an obvious description.
- [ ] No internal names: no internal team, system, project or codename that
      isn't already public.
- [ ] Nothing that answers a security question: no birthplace, schools,
      pets, first car, mother's maiden name, favourite anything.
- [ ] Nothing about where or when: region at most, months not dates, no
      schedules, travel, availability or routine.
- [ ] Contact is links to public profiles only.
- [ ] Every claim cites its source: a public link, an agent review (what was
      reviewed and the month), or Stephen's own statement.
- [ ] The diff in the staging run's log shows only what you meant to change.
