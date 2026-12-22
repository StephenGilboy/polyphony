# Phase 0 kit: Motifs from separate repos

A throwaway test of the riskiest parts of running Motifs that live outside this
repo. It uses made-up data, its own names (all start with `segue-spike-`) and
its own Workers, databases and buckets. It never touches Polyphony's staging or
production, and nothing here is production code.

It asks two questions on real Cloudflare:

1. **Sandbox.** Can a deliberately bad Motif get data out, reach another
   Motif, or keep going after a pause?
2. **Data.** Is a copy taken during writes whole, does it restore into an
   empty database, does switching a version back keep every row, does a deleted
   database come back, and does the lock on copies hold?

## Run it

From a machine signed in with `wrangler login`, never on CI:

```sh
npm ci
npm run local                       # everything that works without Cloudflare
export CLOUDFLARE_ACCOUNT_ID=...    # the account to use
npm run deploy                      # refuses if any segue-spike-* name is taken
npm run check                       # writes results.json: no ids, addresses or keys
npm run teardown                    # removes only what deploy recorded, then checks
```

`.run/` holds the run's made-up keys and addresses. Git ignores it, and
teardown deletes it. Every Worker answers "not found" without the run's key,
apart from the two that play the outside internet.
