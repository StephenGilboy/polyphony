"""Runs a command in a terminal of its own and answers it.

pty.py STEPS COMMAND...: STEPS is JSON, a list of {"wait": text, "send": text
or "signal": name}; each is done once its text has been printed after the last
one. Prints {"out", "code"}. Python because Node can't make a terminal.
"""
import json
import os
import pty
import select
import signal
import sys
import time

steps = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[2], sys.argv[2:])
out, mark, end = b"", 0, time.monotonic() + 80
while time.monotonic() < end:
    if steps and steps[0]["wait"].encode() in out[mark:]:
        step = steps.pop(0)
        mark = len(out)
        if "signal" in step:
            os.kill(pid, getattr(signal, step["signal"]))
        else:
            os.write(fd, step["send"].encode())
        continue
    if select.select([fd], [], [], 0.2)[0]:
        try:
            got = os.read(fd, 65536)
        except OSError:
            break
        if not got:
            break
        out += got
else:
    os.kill(pid, signal.SIGKILL)
code = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
print(json.dumps({"out": out.decode(errors="replace"), "code": code}))
