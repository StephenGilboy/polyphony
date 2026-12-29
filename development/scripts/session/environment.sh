#!/bin/bash
# Polyphony's cloud environment setup script (FU-542). This text is pasted in
# the environment's settings and only starts main's own setup.sh, so a change
# there needs no new paste. It always exits 0: a failure costs a session its
# tools, never its start. What happened is in ~/polyphony-setup.log.
{
    date -u
    tree="$(mktemp -d)"
    cd polyphony &&
        git archive origin/main | tar -x -C "$tree" &&
        timeout 240 bash "$tree/development/scripts/session/setup.sh" --browser-libs ||
        echo "Polyphony setup failed; run development/scripts/session/setup.sh in the session"
    rm -rf "$tree"
    date -u
} 2>&1 | tee "$HOME/polyphony-setup.log"
exit 0
