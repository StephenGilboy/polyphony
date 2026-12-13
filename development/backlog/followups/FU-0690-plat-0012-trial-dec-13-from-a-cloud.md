---
id: FU-690
picked_up_by: "PLAT-0012 follow-up"
status: "open"
---

PLAT-0012 trial (Dec 13): from a cloud session the lane answers "retry" on any PR whose generated squash message holds a long URL, because the agent proxy refuses commit messages with a URL over 150 characters or with long path or query runs. Hit #176 and #184, which the steward merged by hand, pinned to the head, after a clean dry run. Fix: `build-merge-message.py` shortens or drops such URLs (keep the host and a short path, or move them to the PR link), or the lane falls back to a short message; test with a PR body holding a 200-character URL.
