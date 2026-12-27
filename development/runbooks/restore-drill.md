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

Its report must end with `IT WORKED`. If the rehearsal fails, fix that before opening a real copy.

## The real drill

It takes under a minute of the machine's time (14 seconds on the Owner's Mac, 2026-12-27), plus the time to paste a key and an address. The first build of the tools takes several minutes more.

1. **Install what it needs**, also in a clone that was installed before: the drill uses a package that older ones lack.

   ```sh
   development/scripts/check.sh --only fetch
   development/scripts/check.sh --only tools
   development/scripts/check.sh --only edge-wasm
   ```

2. **See what the machine lacks.** This reads the names and values of public settings, and lists the bucket. It opens nothing.

   ```sh
   node development/scripts/backup/restore-drill.mjs --check
   ```

   It says `ready`, or names every missing thing and the command that fixes it. It uses the Owner's own `gh` and `wrangler` sign-ins.
3. **Try the terminal, with made-up text.** Do this in the same terminal program as the real run, on a machine that hasn't run the drill before:

   ```sh
   node development/scripts/backup/restore-drill.mjs --try-paste
   ```

   Paste some made-up text while it waits, and again at the question. It is right when no letter of it shows anywhere, the number it prints is the length of the last paste, a letter typed afterwards shows as usual, and the up arrow brings back only the drill's command. If anything else happens, stop and tell an agent. Then run `--rehearse` on this machine too.
4. **Run it.**

   Owner: in a terminal of your own, never through an agent, because it asks for the recovery key:

   ```sh
   node development/scripts/backup/restore-drill.mjs
   ```

   It fetches the copies still sealed and checks who signed them. Then it asks for production's Owner recovery key ("Polyphony recovery key, production"), and after opening the copies for the address the Owner signs in with. **Wait for each question before you paste.** What comes earlier is thrown away. Nothing you type shows, and nothing is written down. A wrong answer is asked for again. Paste nothing after the drill has ended: from then on the shell reads it. Don't end it with `kill -9` or `killall`. If the shell ever says the drill is stopped or suspended, don't type `fg`, because a paste would show after it: close the window.
5. **Read the report.** It worked when every check says `ok` and the last line of the report starts with `IT WORKED`.
6. **Look around.** It prints the scratch site's address. The pages are the site as it was when it was copied. Signing in, sending mail and the chat don't work there, because nothing can go out. A link that names the live site opens the live site.
7. **Press Enter.** The scratch site and everything opened are deleted, and the last line says `Deleted`. Ctrl-C, Ctrl-D, closing the window, a failure and a crash of the drill delete them too. Ctrl-C can take five seconds.

The report names each copy by its time and says `ok` or `FAIL` for each check. It never says what a copy holds, so it can be shared. Record the result where the drill was asked for.

**If the last line wasn't `Deleted`**, because the machine stopped or both of its processes were killed, clean up by hand. When both were killed, the scratch site is still running, for this machine alone, and holds the opened data until it is ended or the machine restarts. So look for it first, and end each one the drill left with `kill` and its number (another development server of yours can be in the list too):

```sh
pgrep -fl 'workerd serve'
```

Then delete the folder, with no drill running. `no matches found` is good news: nothing was left.

```sh
rm -rf "${TMPDIR:-/tmp}"/polyphony-drill-*
```

If what you type no longer shows in that window, run `stty sane` or open a new one.

**If the key was ever shown, or landed in the shell's history**, treat it as leaked. Clear the terminal and delete that line from the history file, then tell an agent the same day. Whoever has the key still needs the sealed copies, which only the Cloudflare account, its tokens and the Backblaze account can reach, so check those first ([a leaked token](incidents/leaked-cloudflare-or-github-token.md)). The key that signs the copies comes from the same key, so whoever has it and can write to the bucket can also sign a false copy. Replacing the key while copies exist isn't built yet: [the bootstrap](bootstrap.md#the-recovery-keys) says what is.

## What each result means

| What it says | What it means |
| --- | --- |
| `that isn't production's present recovery key` | The saved key is another one, or isn't whole. Paste another saved entry when it asks again. If none fits, tell an agent the same day: GitHub's key still opens the copies |
| `that isn't the address the site signs its Owner in with` | Type the address you get sign-in links at. Capitals don't matter |
| `gh can't read ...`, `this Cloudflare sign-in can't list the copies` | A sign-in is missing or has run out, or the service didn't answer. Do what the line says, or try again later. Nothing was opened |
| `no copy of <component> can be restored` | No copy is signed, whole and usable. Treat it as the daily check's red ([restoring data](restore.md#the-daily-check)) |
| `newer copy passed over` | The drill used an older copy, and says why |
| `lacks <store>` or `lacks the secret ...` | The copy misses something and doesn't say so, so a restore from it would lose that. Ask an agent the same day |
| `isn't signed with a key that comes from this recovery key` | The public keys in GitHub aren't the ones this key gives. Don't restore from that copy. Ask an agent the same day |
| `FAIL` on `a recent one` | The copy is over two days old, or dated in the future. The nightly run has stopped or its clock is wrong: [restoring data](restore.md#the-daily-check) |
| `FAIL` on `left nothing out` | A store was too large to copy, so a restore would start it empty |
| `FAIL` on `sealed to both recovery keys` | One of the two keys may not open that copy. Ask an agent the same day |
| `then migrated` | Expected after a release: the copy is from before a database change, which was applied to it |
| `the drill can't be loaded` | A package is missing or too old, or Node is. Nothing was asked or opened. Run the three commands it prints |
| `ended from outside` | Something killed the drill's process. What it had opened is deleted. Run it again |
| `could not be loaded`, or `isn't what its copy holds` | The restore itself is wrong. Open a follow-up the same day |
| `FAIL` on `the home page's words are the live page's` | Expected if the page was published again since the copy, or this clone isn't the version production runs. `couldn't be read` means the live site didn't answer |
| `FAIL` on `Lockdown reads as off` | Lockdown was on when the copy was made, or Fermata didn't start. With Lockdown on, the checks of what a visitor can read fail too |
| `FAIL` on `the site can send nothing out` | Don't use the drill until an agent has looked |
| `FAIL` on any other check | The site doesn't work from its copy, or this clone doesn't. Run `--rehearse`: if that is `ok`, look at the copy |
| `something unexpected failed at ...` | It names the step, and hides the error's own words because they could quote a copy. Give an agent the step |

## What the drill doesn't prove

- **Loading into Cloudflare.** The local stores run Cloudflare's own engine, but a deploy that restores a lost store isn't built yet (OPS-0005).
- **The private settings.** Limits, lifetimes, the chat's, Fugue's and the Library's settings are in no copy, only in GitHub, where nobody can read them back. The drill uses made-up ones.
- **People's access.** No Grant or token is copied, on purpose, so after a real restore every client connects again. Whether the Owner's authenticator still signs in isn't tried.
- **Fermata's last step.** Forget me requests and Lockdowns after the copy aren't repeated yet (OPS-0005).
- **The copies at Backblaze.** The drill reads Cloudflare's.
- **Any single switch.** Whether a Motif was switched off is in no copy: Cadence starts with every Motif on.
