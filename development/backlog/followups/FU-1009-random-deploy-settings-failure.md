---
id: FU-1009
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

A full local gate failed on 2026-12-24 in one `environments.test.sh` scenario, the one that runs every deploy-settings unit test, on a change that touches none of its files. The same code then passed three times out of three, and the log didn't name the unit test. The cause: the tests draw new backup keys on every run, and in about 1 run in 100 a key holds, by chance, one of the numbers a test looks for as a leaked setting. On the way a second random cause was found: the tests' stand-in for Cloudflare's API hangs up on a client that is quiet for 5 seconds, so a Wrangler that a busy machine holds up for longer can fail its next call. Draw the keys again when they hold such a number, keep the connection, and make each suite that runs unit tests print the name, message and difference of every one that fails.
