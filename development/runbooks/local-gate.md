# The local gate

How to run the gate in your own session before you push (AGENTS.md, Build step 5), and what to do when it stalls or dies. PLAT-0016, PLAT-0017.

## Run it

```sh
development/scripts/local-gate.sh            # what the change affects, under the watchdog
development/scripts/local-gate.sh --full     # everything
development/scripts/local-gate.sh --fast     # any check.sh flags pass through
```

By default it plans the run the way pull request CI does (D-362): `main`'s copy of `development/scripts/affected.py` (never your branch's), against the merge base of `HEAD` with `origin/main` (fetched first). It says what it planned, for example `local-gate: affected run: crates fermata; edge workers/fermata`. A change to the gate's scripts, a lockfile, infra or a workflow plans a full run, and so does anything the plan can't be made for (no `origin/main`, a shallow clone, an `affected.py` error), with the reason. `main` still runs everything before a deploy.

With no flags of your own, the network steps run first and every later step then runs in a namespace with no network (`unshare -rn`), as in CI. That is what lets the suites' offline proof count those steps instead of running each again (FU-926), so expect two `gate passed` lines before the summary. With your own flags, `check.sh` runs once with the network, and a run that includes the suites takes about 10 minutes longer. A machine that blocks namespaces also gets one run, and there a run that includes the suites fails: their offline scenario needs a namespace.

It runs `development/scripts/check.sh` with your flags, prints its output as usual, and ends with one summary line naming the mode (`affected`; `targeted` when the plan also names script suites; `full`; or `partial` for `--only`/`--fast`):

```text
local-gate: affected 6.1 min passed at suites head abc1234 started 2026-12-15T01:55:00Z
```

Use `--full` when the plan or a reviewer says the change is risky, or before asking for an Owner merge you want certain of.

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

- **Stalled:** no output and no CPU use for 10 minutes (`LOCAL_GATE_STALL_MIN`). The step it names is where it hung. Re-run that step alone (`check.sh --only <step>`) to see whether it hangs again before you look further.
- **Timed out:** the whole run passed 75 minutes (`LOCAL_GATE_LIMIT_MIN`). Something is much slower than usual; say so under "What slowed me down". The limit is wall-clock time from the start, so time the session spent paused counts toward it (a pause only restarts the stall clock). After a long pause, a time-out is not a slow gate: run it again.
- Either way every process the run started is stopped, the exit status is 124, and the result is never a pass. A second gate in the same tree refuses while one runs.

## Record it

Paste every run for the head you push, passes and failures alike, under `### Local gate runs` in `## How it's tested` of the PR notes:

```sh
development/scripts/local-gate.sh --last
```

These lines are the only lasting record (the session's `target/` goes with it), and they measure the gate: minutes per PR, and how quickly a stall was seen.
