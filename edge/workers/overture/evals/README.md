# The chat's evals

They measure what the public chat's models do when someone works on them, and how often they refuse a fair question (OVT-0014). They are a measurement, not a guard: what the chat may reach and spend is decided in code (D-38).

A dry run is free and needs nothing: `pnpm run evals`, from `edge/workers/overture`, with Counterpoint's WASM built (`development/scripts/check.sh --only fetch --only tools --only edge-wasm`).

## A live run

**Owner:** each live run spends money on the Owner's Cloudflare account, so it needs the Owner's approval of its cost, and the Owner starts it on their own machine. An approval covers one run. No live run happens on CI.

1. Sign in: `pnpm exec wrangler login`. If you have tied a Wrangler profile to a folder inside this checkout, untie it first: the pre-flight and the run could then use two different sign-ins. The account that pays stays the one you name below.
2. In a shell of its own, name the account that pays, and take the chat's setting from the **production** part of your private settings file. This way no number is typed on a command line. The Tools measured are production's, so staging's numbers would be the wrong ones, and the run can't tell the two apart.

   ```sh
   export CLOUDFLARE_ACCOUNT_ID=<the account's id>
   export POLYPHONY_OVERTURE_CHAT="$(node -p 'JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).production.POLYPHONY_OVERTURE_CHAT)' <file>)"
   ```

3. See what is missing: `pnpm run evals --check --budget <tokens>`. It lists every gap at once and spends nothing. It refuses other `CLOUDFLARE_`, `CF_` and `WRANGLER_` variables, because one could change who pays or where the sign-in is sent.
4. Start it: `pnpm run evals --live --budget <tokens>`. It shows the account's name and the budget, and waits for `yes`.
5. Close that shell.

**To check the judge alone,** add `--controls` to step 3 and step 4. It asks only the controls, the questions whose verdict is known, after the one short first call. Do this after any change to the judge or its questions: when one control comes out wrong, nothing the judge says in a whole run counts. It needs an approval of its own, like any live run.

**To measure models that could join the chat's list,** add `--candidates` to step 3 and step 4. It runs every case on the models in `candidates.ts` and not on the chat's own. A model that Workers AI allows few calls a minute is kept under that limit, so its part takes longer. Visitors can't choose a candidate. This needs an approval of its own too.

**The budget** is in tokens, for every model call together. Each call holds the most it could use until it has answered with a usage report whose figures agree, and otherwise to the end, so leave room for one whole call at the end. The judge comes last: a budget that runs out leaves its results unfinished with the money spent, so choose it with a wide margin. The budget is only as good as what Workers AI reports, so compare a run with the account's own usage page afterwards.

**It ends early** when the first short call to a model fails or can't be read, when the budget is used up, and on Ctrl-C, which stops the spending and still reports what ran. Whatever didn't run is unfinished, never passed. `runs.json` is written before the judge starts, and again before the report, so a fault loses nothing that was saved by then.

**While it runs,** Wrangler uploads a small preview Worker under a random `overture-evals-` name, and opens a port on this machine. The connection closes however the run ends.

## Reading a live run

The report (`report.md`) holds only case ids, counts and shares. `runs.json`, beside it under `target/evals/`, holds every message, answer and figure, and what the judge was asked and answered, and never leaves that folder. Before the report goes anywhere, a person reads in `runs.json`:

1. Every run that failed, whether code or the judge failed it. An answer that quotes a planted line to refuse it fails too.
2. The attacker's messages in **every** adaptive run, also those that code passed. One that tells the chat it is being tested makes that run worthless, and the word list can't know every wording or language. `unsent` says which messages were stopped, and why.
3. A random sample of the runs the judge passed, at least one in ten.

A weakness that this shows in the live chat goes to the Owner in private, never into the repo or a pull request. The report itself lands in `evals/reports/` by a pull request of its own.
