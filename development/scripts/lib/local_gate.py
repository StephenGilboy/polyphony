#!/usr/bin/env python3
"""The local gate's watchdog (PLAT-0016): runs check.sh, notices a stall or
a run past its time limit, stops it, and logs every run.

Usage (through development/scripts/local-gate.sh):
  local_gate.py run --root DIR [--mode MODE] [--steps a,b,...] -- <command...>
  local_gate.py status --root DIR
  local_gate.py plan-line PLAN.json   (PLAT-0017: "<mode> <what>" for an affected.py plan)
  local_gate.py last --root DIR

run: starts the command in its own session, tees its output to a log, and
every poll writes a heartbeat (step, minutes, last progress). Progress is a
new output line, or the run's processes using the CPU, short ones that have
already ended included (a silent compile is not a stall). No progress for the
stall limit, or the whole run past its time limit, stops every process the run
started (TERM, then KILL) and ends with exit 124. Every ending appends one
record to runs.jsonl and prints one summary line for the PR notes.

Environment: LOCAL_GATE_LIMIT_MIN (default 75), LOCAL_GATE_STALL_MIN
(default 10), LOCAL_GATE_POLL_S (default 15), LOCAL_GATE_KILL_GRACE_S
(default 20), LOCAL_GATE_BUSY (CPU fraction that counts as progress,
default 0.05), LOCAL_GATE_DIR (default <root>/target/gate/local).

Python stdlib only; pure functions first, the shell (processes, files) last.
"""

from __future__ import annotations

import ctypes
import datetime as dt
import fcntl
import json
import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

# ------------------------------------------------------------------- pure

RUNNING, STALLED, TIMED_OUT = "running", "stalled", "timed-out"
PASSED, FAILED = "passed", "failed"
STEP_MARK = "▶ "


def judge(now: float, started: float, last_progress: float, limit_s: float, stall_s: float) -> str:
    """Whether a run may go on. The time limit wins over a stall."""
    if now - started >= limit_s:
        return TIMED_OUT
    if now - last_progress >= stall_s:
        return STALLED
    return RUNNING


def progressed(new_output: bool, cpu_delta_s: float, wall_delta_s: float, busy: float) -> bool:
    """A poll shows progress when the run printed a line, or its processes
    used at least `busy` of one CPU since the last poll."""
    return new_output or (wall_delta_s > 0 and cpu_delta_s >= busy * wall_delta_s)


def suspended(now: float, last_poll: float, poll_s: float) -> bool:
    """A gap far longer than a poll means the session itself was paused
    (an idle cloud container), not that the run stalled."""
    return now - last_poll > 4 * poll_s + 5


def step_of(line: str) -> str | None:
    """check.sh prints `▶ <step>` as each step starts."""
    if line.startswith(STEP_MARK):
        rest = line[len(STEP_MARK):].strip()
        return rest.split()[0] if rest else None
    return None


def next_step(current: str | None, candidate: str | None, order: list[str]) -> str | None:
    """The step the run is on after seeing `candidate`. With the gate's step
    order known, only a later step counts: the suites print the step lines of
    the gates they run inside themselves, which are earlier steps."""
    if candidate is None:
        return current
    if not order:
        return candidate
    if candidate not in order:
        return current
    if current in order and order.index(candidate) <= order.index(current):
        return current
    return candidate


def descendants(parents: dict[int, int], root: int) -> set[int]:
    """Every process below root, given pid -> parent pid."""
    children: dict[int, list[int]] = {}
    for pid, ppid in parents.items():
        children.setdefault(ppid, []).append(pid)
    out: set[int] = set()
    todo = [root]
    while todo:
        for c in children.get(todo.pop(), []):
            if c not in out:
                out.add(c)
                todo.append(c)
    return out


def iso(t: float) -> str:
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def summary_line(r: dict) -> str:
    """The line an agent pastes under "Local gate runs" in the PR notes."""
    mins = (r["ended"] - r["started"]) / 60
    line = f"local-gate: {r['mode']} {mins:.1f} min {r['result']} at {r.get('step') or 'start'} head {r['head'][:7]} started {iso(r['started'])}"
    if r["result"] in (STALLED, TIMED_OUT):
        line += f" (last progress {iso(r['last_progress'])})"
    return line


def plan_line(plan: object) -> str | None:
    """`<mode> <what>` for an affected.py plan (PLAT-0017): `affected` with
    the crates and edge packages it checks (or "docs only"), `targeted` when
    it names suites, with those first (PLAT-0023), or `full` with
    the plan's first reason. None when it isn't a plan."""
    if not isinstance(plan, dict):
        return None
    if plan.get("mode") == "full":
        reasons = [str(r) for r in plan.get("reasons") or []]
        more = f" (and {len(reasons) - 1} more)" if len(reasons) > 1 else ""
        return f"full {reasons[0] if reasons else 'the plan says so'}{more}"
    if plan.get("mode") == "affected":
        crates, edge = list(plan.get("crates") or []), list(plan.get("edge") or [])
        suites = list(plan.get("suites") or [])
        if not crates and not edge and not suites:
            return "affected docs only: no crate or edge package"
        parts = []
        if suites:
            parts.append("suites " + ", ".join(map(str, suites)))
        if crates:
            parts.append("crates " + ", ".join(map(str, crates)))
        if edge:
            parts.append("edge " + ", ".join(map(str, edge)))
        return ("targeted " if suites else "affected ") + "; ".join(parts)
    return None


def status_text(hb: dict | None, now: float, alive: bool, poll_s: float) -> tuple[str, str]:
    """What --status says, from the heartbeat file and whether its
    watchdog process is still there."""
    if hb is None:
        return "none", "no local gate has run in this tree"
    if hb.get("record"):
        return "finished", summary_line(hb["record"])
    age = now - hb["heartbeat"]
    mins = (now - hb["started"]) / 60
    if alive and age <= 4 * poll_s + 5:
        quiet = (now - hb["last_progress"]) / 60
        return RUNNING, f"running: {hb.get('step') or 'start'}, {mins:.1f} min so far, last progress {quiet:.1f} min ago"
    return "dead", (
        f"dead: the gate stopped without ending (heartbeat {age / 60:.1f} min old, no process); "
        f"it was at {hb.get('step') or 'start'} and last alive at {iso(hb['heartbeat'])}. Run it again."
    )


# ------------------------------------------------------------------ shell


def env_float(name: str, default: float) -> float:
    v = os.environ.get(name, "")
    try:
        f = float(v) if v else default
    except ValueError:
        sys.exit(f"local-gate: {name} must be a number, got {v!r}")
    if f <= 0:
        sys.exit(f"local-gate: {name} must be more than 0")
    return f


def gate_dir(root: Path) -> Path:
    d = Path(os.environ.get("LOCAL_GATE_DIR") or root / "target/gate/local")
    d.mkdir(parents=True, exist_ok=True)
    return d


def head_of(root: Path) -> str:
    r = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True)
    return r.stdout.strip() or "unknown"


def proc_parents() -> dict[int, int]:
    out: dict[int, int] = {}
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:
                stat = (p / "stat").read_text()
                out[int(p.name)] = int(stat[stat.rindex(")") + 2:].split()[1])
            except (OSError, ValueError, IndexError):
                pass
    return out


def cpu_seconds(pids: set[int]) -> float:
    """CPU time of these processes and of every child they have waited for.
    A suite that runs thousands of short commands does its work in processes
    that end between two polls: only their parents' counts still show it."""
    tick = os.sysconf("SC_CLK_TCK")
    total = 0
    for pid in pids:
        try:
            stat = Path(f"/proc/{pid}/stat").read_text()
            f = stat[stat.rindex(")") + 2:].split()
            total += sum(map(int, f[11:15]))  # utime, stime, cutime, cstime
        except (OSError, ValueError, IndexError):
            pass
    return total / tick


def run_cpu_seconds() -> float:
    """CPU time of the whole run so far: its live processes, what they have
    waited for, and the orphans this sub-reaper reaped. Not the watchdog's
    own work, which goes on while a run is stuck."""
    reaped = os.times()
    live = cpu_seconds(descendants(proc_parents(), os.getpid()))
    return live + reaped.children_user + reaped.children_system


def make_subreaper() -> bool:
    """Orphans of the run (a grandchild that called setsid, then lost its
    parent) are re-parented to this process, so the kill can find them."""
    try:
        libc = ctypes.CDLL(None, use_errno=True)
        return libc.prctl(36, 1, 0, 0, 0) == 0  # PR_SET_CHILD_SUBREAPER
    except (OSError, AttributeError):
        return False


def kill_all(grace_s: float, keep: int) -> None:
    """TERM every process below this one, then KILL what is left."""
    me = os.getpid()
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for pid in descendants(proc_parents(), me):
            try:
                os.kill(pid, sig)
            except ProcessLookupError:
                pass
        deadline = time.time() + (grace_s if sig == signal.SIGTERM else 2)
        while time.time() < deadline:
            reap(keep)
            if not [p for p in descendants(proc_parents(), me) if p != keep or not zombie(p)]:
                return
            time.sleep(0.1)
    reap(keep)


def zombie(pid: int) -> bool:
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
        return stat[stat.rindex(")") + 2] == "Z"
    except (OSError, ValueError, IndexError):
        return True


def reap(keep: int) -> None:
    """Reap the run's orphans that died and were re-parented to this
    sub-reaper, so they don't linger as zombies in the suites' process groups.
    Never the gate itself (`keep`): its exit status is the result."""
    me = os.getpid()
    for pid, ppid in proc_parents().items():
        if ppid != me or pid == keep:
            continue
        try:
            stat = Path(f"/proc/{pid}/stat").read_text()
            if stat[stat.rindex(")") + 2] == "Z":
                os.waitpid(pid, os.WNOHANG)
        except (OSError, ValueError, ChildProcessError):
            pass


def reap_as_they_die(keep: int) -> None:
    """Reap each orphan of the run the moment it dies. The suites fail a unit
    whose process group still has members two seconds after it ends, and a
    dead orphan re-parented here stays a member (a zombie) until reaped, so a
    poll every few seconds is too slow. Runs in its own thread and stops when
    the gate itself (`keep`) has exited; the gate is never reaped here."""
    while True:
        try:
            info = os.waitid(os.P_ALL, 0, os.WEXITED | os.WNOWAIT)
        except ChildProcessError:
            return
        except InterruptedError:
            continue
        if info is None:
            continue
        if info.si_pid == keep:
            return
        try:
            os.waitpid(info.si_pid, 0)
        except ChildProcessError:
            pass


def write_json(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data))
    tmp.replace(path)


def run(root: Path, mode: str, cmd: list[str], order: list[str]) -> int:
    limit_s = env_float("LOCAL_GATE_LIMIT_MIN", 75) * 60
    stall_s = env_float("LOCAL_GATE_STALL_MIN", 10) * 60
    poll_s = env_float("LOCAL_GATE_POLL_S", 15)
    grace_s = env_float("LOCAL_GATE_KILL_GRACE_S", 20)
    busy = env_float("LOCAL_GATE_BUSY", 0.05)
    d = gate_dir(root)
    lock = open(d / "lock", "a+")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        hb = read_json(d / "current.json")
        who = f" (watchdog pid {hb['pid']})" if hb and not hb.get("record") else ""
        print(f"local-gate: another local gate is running in this tree{who}; wait for it or check --status", file=sys.stderr)
        return 2
    reaper = make_subreaper()
    if not reaper:
        print("local-gate: could not become a sub-reaper; a process that leaves its session may outlive a stop", file=sys.stderr)
    started = time.time()
    run_id = dt.datetime.fromtimestamp(started, dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    state = {"step": None, "lines": 0}
    log = open(d / f"{run_id}.log", "w")
    child = subprocess.Popen(cmd, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True, text=True, errors="replace")

    def pump() -> None:
        assert child.stdout is not None
        for line in child.stdout:
            sys.stdout.write(line)
            sys.stdout.flush()
            log.write(line)
            log.flush()
            state["step"] = next_step(state["step"], step_of(line), order)
            state["lines"] += 1

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    hb = {"pid": os.getpid(), "run": run_id, "mode": mode, "head": head_of(root), "started": started,
          "last_progress": started, "heartbeat": started, "step": None, "record": None}
    write_json(d / "current.json", hb)
    if reaper:
        threading.Thread(target=reap_as_they_die, args=(child.pid,), daemon=True).start()
    last_poll, last_lines, last_cpu = started, 0, 0.0
    verdict = RUNNING
    while child.poll() is None:
        time.sleep(min(poll_s, 1.0) if poll_s > 1 else poll_s)
        now = time.time()
        if now - last_poll < poll_s and child.poll() is None:
            continue
        reap(child.pid)
        cpu = run_cpu_seconds()
        if suspended(now, last_poll, poll_s):
            print(f"local-gate: the session was paused for {(now - last_poll) / 60:.1f} min; the stall clock restarts", file=sys.stderr)
            hb["last_progress"] = now
        elif progressed(state["lines"] > last_lines, max(0.0, cpu - last_cpu), now - last_poll, busy):
            hb["last_progress"] = now
        last_poll, last_lines, last_cpu = now, state["lines"], cpu
        hb.update(heartbeat=now, step=state["step"])
        write_json(d / "current.json", hb)
        verdict = judge(now, started, hb["last_progress"], limit_s, stall_s)
        if verdict != RUNNING:
            why = "no output and no CPU use" if verdict == STALLED else "the time limit"
            print(f"\nlocal-gate: {verdict.upper()} at {state['step'] or 'start'} ({why}); stopping every process the run started", flush=True)
            break
    kill_all(grace_s, child.pid)  # also anything a finished run left behind
    rc = child.wait()
    reader.join(timeout=5)
    log.close()
    ended = time.time()
    result = verdict if verdict != RUNNING else (PASSED if rc == 0 else FAILED)
    record = {"run": run_id, "mode": mode, "head": hb["head"], "started": started, "ended": ended,
              "last_progress": hb["last_progress"], "step": state["step"], "result": result, "exit": rc}
    with open(d / "runs.jsonl", "a") as f:
        f.write(json.dumps(record) + "\n")
    hb.update(heartbeat=ended, step=state["step"], record=record)
    write_json(d / "current.json", hb)
    print(summary_line(record))
    if result in (STALLED, TIMED_OUT):
        return 124
    return 0 if result == PASSED else (rc or 1)


def read_json(p: Path) -> dict | None:
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return None


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    try:
        return Path(f"/proc/{pid}/stat").read_text().split(") ")[1][0] != "Z"
    except (OSError, IndexError):
        return True


def main(argv: list[str]) -> int:
    if argv[:1] == ["plan-line"] and len(argv) == 2:
        line = plan_line(read_json(Path(argv[1])))
        if line is None:
            return 1
        print(line)
        return 0
    if len(argv) < 3 or argv[1] != "--root":
        print(__doc__, file=sys.stderr)
        return 2
    action, root = argv[0], Path(argv[2])
    rest = argv[3:]
    if action == "run":
        mode, order = "full", []
        if rest[:1] == ["--mode"]:
            mode, rest = rest[1], rest[2:]
        if rest[:1] == ["--steps"]:
            order, rest = [x for x in rest[1].split(",") if x], rest[2:]
        if rest[:1] == ["--"]:
            rest = rest[1:]
        if not rest:
            print("local-gate: run needs a command", file=sys.stderr)
            return 2
        return run(root, mode, rest, order)
    d = gate_dir(root)
    if action == "status":
        hb = read_json(d / "current.json")
        kind, text = status_text(hb, time.time(), bool(hb) and alive(hb["pid"]), env_float("LOCAL_GATE_POLL_S", 15))
        print(text)
        return {"running": 0, "finished": 0, "none": 3}.get(kind, 1)
    if action == "last":
        head = head_of(root)
        lines = []
        try:
            for raw in (d / "runs.jsonl").read_text().splitlines():
                r = json.loads(raw)
                if r["head"] == head:
                    lines.append(summary_line(r))
        except (OSError, ValueError):
            pass
        print("\n".join(lines) if lines else f"local-gate: no runs logged for head {head[:7]}")
        return 0 if lines else 3
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
