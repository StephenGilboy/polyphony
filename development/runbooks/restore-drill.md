# Runbook: the restore drill

Practising a restore on a quiet day: production's newest nightly copies are opened, put into a scratch copy of the site on the Owner's own machine, compared with what was copied, and asked what a visitor would ask. Then everything is deleted. It proves that the copies open with the saved recovery key and hold a working site.

It changes nothing at Cloudflare or GitHub. The scratch site listens on `127.0.0.1` only, can send nothing out, and holds no Cloudflare credential. It is not a way to repair production: [restoring data](restore.md) says what can be done for that today.

Run it after a change to what a component stores or copies, after new recovery keys, and otherwise every few months. OPS-0005 plans a monthly drill that runs by itself with GitHub's key; only this one proves the key the Owner saved.

## Rehearse first

This uses a made-up site and throwaway keys, reads nothing from any environment, and takes under a minute once the tools are built. An agent may run it anywhere.

```sh
development/scripts/check.sh --only fetch
development/scripts/check.sh --only tools
development/scripts/check.sh --only edge-wasm
node development/scripts/backup/restore-drill.mjs --rehearse
```

Every line of its report must start with `ok`. If the rehearsal fails, fix that before opening a real copy.

## The real drill

1. **See what the machine lacks.** This reads the names and values of public settings, and lists the bucket. It opens nothing.

   ```sh
   node development/scripts/backup/restore-drill.mjs --check
   ```

   It says `ready`, or names each thing missing and the command that fixes it. It uses the Owner's own `gh` and `wrangler` sign-ins.
2. **Run it.**

   Owner: in a terminal of your own, never through an agent, because it asks for the recovery key:

   ```sh
   node development/scripts/backup/restore-drill.mjs
   ```

   It fetches the copies still sealed, checks who signed them, and only then asks for production's Owner recovery key and the address the Owner signs in with. Neither shows as it is typed, and neither is written down anywhere.
3. **Look around.** It prints the scratch site's address. The pages are the site as it was when it was copied. Signing in, sending mail and the chat don't work there, because nothing can go out.
4. **Press Enter.** The scratch site and everything opened are deleted. Ctrl-C and a failure delete them too. If the machine itself stops, delete the folder `polyphony-drill-…` in its temporary folder by hand.

The report names each copy by its time and says `ok` or `FAIL` for each check. It never says what a copy holds, so it can be shared. Record the result where the drill was asked for.

## What each result means

| What it says | What it means |
| --- | --- |
| `Stopped: that isn't production's present recovery key` | The saved key is another one, or isn't whole. Try the other saved entries. If none fits, tell an agent the same day: GitHub's key still opens the copies, and [the bootstrap](bootstrap.md) replaces the Owner's |
| `no copy of <component> can be restored` | No copy is signed, whole and usable. Treat it as the daily check's red ([restoring data](restore.md#the-daily-check)) |
| `newer copy passed over` | The drill used an older copy, and says why |
| `LEFT OUT as too large` | That store isn't in the copy, so a restore would start it empty |
| `then migrated` | Expected after a release: the copy is from before a database change, which was applied to it |
| `the <store> store isn't what its copy holds` | The restore itself is wrong. Open a follow-up the same day |
| `the home page's words are the live page's: they differ` | Expected if the page was published again since the copy, or this clone isn't the version production runs. Otherwise look at both |

## What the drill doesn't prove

- **Loading into Cloudflare.** The local stores run Cloudflare's own engine, but a deploy that restores a lost store isn't built yet (OPS-0005).
- **The private settings.** Limits, lifetimes, the chat's, Fugue's and the Library's settings are in no copy, only in GitHub, where nobody can read them back. The drill uses made-up ones.
- **People's access.** No Grant or token is copied, on purpose, so after a real restore every client connects again. Whether the Owner's authenticator still signs in isn't tried.
- **Fermata's last step.** Forget me requests and Lockdowns after the copy aren't repeated yet (OPS-0005).
- **The copies at Backblaze.** The drill reads Cloudflare's.
- **Any single switch.** Whether a Motif was switched off is in no copy: Cadence starts with every Motif on.
