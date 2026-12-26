# Runbook: a short public test

Use this when a test needs an address the internet can reach, for example to see how a chat app treats a new kind of MCP server. Nothing here opens without Stephen's OK for that exact test (`AGENTS.md`, Human-gated).

## First, try not to open anything

1. **On the machine itself.** Listen on `127.0.0.1` only and test with a client on the same machine.
2. **On staging.** If the code is Polyphony's, merge it and test it there, behind Access ([staging](staging-access.md)).

Go on only when an outside service has to reach the test and can't get through Access.

## Ask Stephen

Send this, filled in, and wait for a yes to it. The yes must be Stephen's own message, about this test.

> **Can I open a temporary public address for a test?**
> - **Why:** what the test answers, and why the two ways above can't.
> - **What becomes reachable:** the program and the data in it, and which machine or account it runs on.
> - **By whom:** anyone with the address, unless something else guards it.
> - **For how long:** when it stops by itself.
> - **How it closes:** what gets stopped or deleted, and any rule this test needs an exception from.
> - **Who checks it is gone:** the session that opened it, from outside, and it tells you the result.

Read the rules on the machine or account you will use before you ask, so one ask covers every exception. Longer, wider, another program or another kind of address is a new ask.

## What every test keeps to

- Made-up data only: no real content, credential, or connection to staging or production.
- A long random secret in the path. Every other path answers 404. The secret stays out of the repo.
- It stops by itself at the agreed time, even if the session dies.
- It serves one small program, never a folder, a development server or a whole machine.

## Pick one way

**A throwaway Worker** is the first choice, because nothing on a person's machine is exposed. Agree on the account and the Worker's name with Stephen, and start the name with `public-test-`, so a leftover is easy to spot. Check that no Worker has that name before you deploy. It gets its own `workers.dev` address, no route, no binding to anything of Polyphony's, and an expiry time after which it refuses everything. Deploy only that Worker and, when done, delete only that Worker. It is never part of Polyphony's deploys, so D-47's pipeline doesn't carry it.

**A quick tunnel** to a program on `127.0.0.1` is for when the test must run on a machine. Use no account and an empty configuration, so no existing tunnel is touched, and give the tunnel its own time limit. As of 2026-12-26 claude.ai's connectors stop after `initialize` on `trycloudflare.com` addresses ([issue 1214](https://github.com/anthropics/claude-ai-mcp/issues/1214)), so use the Worker for those.

## Close it

1. Stop or delete what you opened, and only that, as soon as the test is over. Don't wait for the expiry.
2. From outside, check that the address no longer answers as the test did. For a Worker, also check that it is gone from the account's list.
3. Ask Stephen to remove any connector or sign-in made for the test.
4. Tell Stephen it is closed and what you checked. If you can't confirm that it closed, say so at once.

Something found open without an OK gets closed the same way first, if you opened it. Then write it up as an incident (`AGENTS.md`, "Notes, credentials and unasked actions"). If you didn't open it, leave it and tell Stephen at once.
