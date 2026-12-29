# The local gate

How to run the gate in your own session before you push (AGENTS.md, Build step 5), and what to do when it stalls or dies. PLAT-0016, PLAT-0017.

## Run it

```sh
development/scripts/local-gate.sh            # what the change affects, under the watchdog
development/scripts/local-gate.sh --full     # everything
development/scripts/local-gate.sh --fast     # any check.sh flags pass through
```

By default it plans the run the way pull request CI does (D-362): `main`'s copy of `development/scripts/affected.py` (never your branch's), against the merge base of `HEAD` with `origin/main` (fetched first). It says what it planned, for example `local-gate: affected run: crates fermata; edge workers/fermata`.

- **A targeted run** (D-403): a change to release files (the deploy, environment, bootstrap, repo-settings, infra and Lockdown scripts, the live checks, `infra/`, an edited Wrangler config, or `deploy.yml`, `drift.yml`, `live-nightly.yml` or `state-rotate.yml`) or to a runbook also runs the script suites that read them, and the crates and edge packages that read the changed file. Release files take about 17 minutes, runbooks about 1. A story or a plan also runs the one suite that lists them all, `merge/backlog.test.sh`, in about 6 seconds (FU-960).
- **A full run:** a change to the gate's own scripts, any other workflow, a lockfile or `package.json` at any depth, an added or deleted Wrangler config, or anything the rules don't place. So does a plan that can't be made (no `origin/main`, a clone that stays shallow, an `affected.py` error), with the reason.

Pull request CI and `main`'s check narrow the same way. The suites a targeted run skips next run in the nightly full run, and on the exact commit before production (D-363). Staging deploys on the push, so a break in one of them can be on staging until the nightly.

If the `affected` suite says a suite or member reads an area that wouldn't select it, add the suite to that area's row in `AREAS` (`affected.py`), or give the read a reason in `ACCEPTED_READS`. If it names a line it can't follow, write the path in a way it can (`"$ROOT/development/..."`), or, for a message that only mentions the path, list it in `SUITE_MESSAGES` or `MEMBER_MESSAGES` (`tests/affected/cases.py`). If it names a call that lists a folder, write the folder in the call as `join(REPO, "its/path")`, in one string, or give the call a reason in `LISTINGS` (same file). It names every form it can't read in full, so a correct call can need one of the two. It can't see every read. Examples: one through `git` or a copy of the repository, a relative path after a `cd`, a bare path in `merge.test.sh`, a read in a script listed in `PATH_TABLES`, a folder name or a whole scripts folder held in a variable, and a path kept in a data file (the plan, `development/backlog/plans/PLAT-0023.md`, lists the known ones). Put a suite that does that in its row yourself.

With no flags of your own, the network steps run first and every later step then runs in a namespace with no network (`unshare -rn`), as in CI. That is what lets the suites' offline proof count those steps instead of running each again (FU-926), so expect two `gate passed` lines before the summary. With your own flags, `check.sh` runs once with the network, and a run that includes the suites takes about 10 minutes longer. A machine that blocks namespaces also gets one run, and there a run that includes the suites fails: their offline scenario needs a namespace.

It runs `development/scripts/check.sh` with your flags, prints its output as usual, and ends with one summary line naming the mode (`affected`, `targeted`, `full`, or `partial` for `--only`/`--fast`):

```text
local-gate: affected 6.1 min passed at suites head abc1234 started 2026-12-15T01:55:00Z
```

Use `--full` when the plan or a reviewer says the change is risky, or before asking for an Owner merge you want certain of.

## A cloud session's tools

An agent's cloud session comes with an older Node and pnpm than the pins, and a clone with only the newest commits (FU-542).

- **Node, pnpm and the browsers' OS libraries** come from the cloud environment's setup script, before the session starts. What is pasted there is `development/scripts/session/environment.sh`, which only runs `main`'s `development/scripts/session/setup.sh`. The result is reused for about two days, so after a pin changes a session can still have the old version.
- **The full history** can't come from there: a session's start fetches only the newest commits again. `local-gate.sh` fetches the rest when it needs to.

If the `pins` step names a wrong version, run `development/scripts/session/setup.sh`: it installs the pins of the tree it is in and the history, in under a minute. If a new session has none of it, `~/polyphony-setup.log` says what failed; no log means that the environment has no setup script.

A failed result is kept for about two days like a good one. To have new sessions run the script again, Owner: change the date in the pasted text, in the environment's settings under Setup script, and save. Sessions that are already open keep what they have.

A new Node pin needs its lines in `development/scripts/session/node.sha256`, or the `pins` step fails: take them from the release's `SHASUMS256.txt` on nodejs.org, after checking its signature against a release key that Node's README lists.

Owner: only a change to `environment.sh` itself needs a new paste, in the environment's settings under Setup script.

## Wait for it in the turn

The gate runs in your container, so stay in the turn until it ends (AGENTS.md, Sessions, rule 5). An idle cloud container is suspended, and that kills the gate: never end the turn, or schedule a wake-up, while it runs.

- **A run that fits in one blocking command** (most affected-only runs, a few minutes): run it in the foreground as one command, with a timeout long enough for it.
- **A longer run** (a full run takes 30 to 40 minutes): start it in the background (`setsid nohup development/scripts/local-gate.sh >/dev/null 2>&1 &`), then wait with the longest sleep a call allows (about 9.5 minutes) followed by `--status` (below), and repeat until it ends. Each check-in re-reads the session's whole context, so make few of them and keep their output to the status line or the last lines of a log.

If `--status` still says `dead`, the container was suspended anyway: run it again, and note it under "What slowed me down".

Waits that don't need the container (CI on GitHub, a review in another session, the Owner) are different: end the turn and schedule a wake-up.

## Check on it

```sh
development/scripts/local-gate.sh --status
```

- `running: <step>, N min so far, last progress N min ago`: leave it.
- `dead: the gate stopped without ending ...`: the session was suspended or killed under it. Nothing is running. Run it again.
- the summary line: it finished.

## When it stops by itself

- **Stalled:** no output and no CPU use for 10 minutes (`LOCAL_GATE_STALL_MIN`). The step it names is where it hung. Re-run that step alone (`check.sh --only <step>`) to see whether it hangs again before you look further. A step stuck retrying a command can look busy, because the CPU of commands that have ended counts too (FU-955). It then ends by a time limit instead: the suite unit's own, or "Timed out" below.
- **Timed out:** the whole run passed 75 minutes (`LOCAL_GATE_LIMIT_MIN`). Something is much slower than usual; say so under "What slowed me down". The limit is wall-clock time from the start, so time the session spent paused counts toward it (a pause only restarts the stall clock). After a long pause, a time-out is not a slow gate: run it again.
- Either way every process the run started is stopped, the exit status is 124, and the result is never a pass. A second gate in the same tree refuses while one runs.

## Record it

Paste every run for the head you push, passes and failures alike, under `### Local gate runs` in `## How it's tested` of the PR notes:

```sh
development/scripts/local-gate.sh --last
```

These lines are the only lasting record (the session's `target/` goes with it), and they measure the gate: minutes per PR, and how quickly a stall was seen.
