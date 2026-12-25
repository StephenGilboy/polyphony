---
id: FU-955
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The local gate's watchdog stopped a healthy run on 2026-12-23 ("no output and no CPU use"). `merge.test.sh` was the last suite in the lanes and prints only when it ends. Its work is thousands of short `git` and `python3` processes, and `cpu_seconds` (`lib/local_gate.py`) adds up only the processes alive at each poll, so their CPU is never seen. FU-872 split that suite in two, which hides the problem until another quiet suite passes 10 minutes. Count the CPU of children that already ended too (`cutime` and `cstime` in `/proc/<pid>/stat`), or have the lanes print a line now and then while a unit runs.
