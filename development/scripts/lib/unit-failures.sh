# shellcheck shell=bash
# What a suite prints when its `node --test` run fails (FU-1009). Sourced.
#
#   unit_failures <log>
#       The names of the failed tests, then each one's place, message and
#       difference, from a log in Node's default (spec) format. Stack frames
#       are left out, errors printed outside the tests (a file that can't
#       load) are kept, and a log with no summary (the runner was stopped)
#       gives its last lines. Always returns 0, so the caller's own `fail`
#       still runs.
unit_failures() {
    awk '
        { last[NR % 40] = $0 }
        /^✖ failing tests:/ { summary = 1; next }
        !summary { if (/Error/ && outside < 20) before[++outside] = $0; next }
        /^[ \t]*$/ || /^ +at .*(:[0-9]+:[0-9]+\)?|\(<anonymous>\))( \{)?$/ { next }
        /^✖ / { names[++failed] = $0 }
        { detail[++lines] = $0 }
        END {
            if (!summary) {
                print "no summary: the run was stopped. Its last lines:"
                for (i = (NR > 40 ? NR - 39 : 1); i <= NR; i++) print last[i % 40]
                exit
            }
            print failed " failed:"
            for (i = 1; i <= failed; i++) print names[i]
            for (i = 1; i <= outside; i++) print before[i]
            for (i = 1; i <= lines && i <= 200; i++) print detail[i]
            if (lines > 200) print "... " (lines - 200) " more lines"
        }
    ' "$1" | sed 's/^/      | /' || true
}
