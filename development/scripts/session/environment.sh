#!/bin/bash
# Polyphony's cloud environment setup script (FU-542). This text is pasted in
# the environment's settings and only starts main's own setup.sh, so a change
# there needs no new paste. It always exits 0: a failure costs a session its
# tools, never its start. What happened is in ~/polyphony-setup.log.
# The result, a failed one too, is kept for about two days. To run it again in
# new sessions, change this date and save: 2026-12-29
{
    date -u
    tree="$(mktemp -d)"
    cd polyphony &&
        { timeout 60 git fetch -q origin +main:refs/remotes/origin/main || echo "could not fetch main; using the copy in the clone"; } &&
        git archive origin/main | tar -x -C "$tree" &&
        timeout -k 10 200 bash "$tree/development/scripts/session/setup.sh" --browser-libs ||
        echo "Polyphony setup failed; run development/scripts/session/setup.sh in the session"
    rm -rf "$tree"
    date -u
} 2>&1 | tee "$HOME/polyphony-setup.log"
exit 0
