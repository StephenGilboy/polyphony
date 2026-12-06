// One-time setup for the CI run (INFRA-0001), run by Stephen on his own
// machine through bootstrap.sh. Idempotent: running it again converges.
//
// setup <zone> <owner/repo> [--no-reviewer]:
//   1. GitHub: create or update the route-spike environment (Stephen as the
//      required reviewer, admins can't bypass, deployments from main only;
//      with --no-reviewer, main only and the merge is the approval), and
//      store the account id as an environment secret.
//   2. Cloudflare: delete any earlier polyphony-route-spike token, create a
//      fresh one limited to the zone and its account (lib/permissions.mjs),
//      expiring in 7 days.
//   3. GitHub: store it and the account id as the environment's secrets.
//   4. Cloudflare: revoke the bootstrap token itself, only if all of the
//      above succeeded.
// remove <owner/repo>: delete the route-spike environment (and its secrets);
//   with a bootstrap token present, also revoke the CI token at once
//   (otherwise it expires on its own).
//
// Reads CLOUDFLARE_BOOTSTRAP_TOKEN from the environment. Never prints or
// writes a token value: the new one goes from the API response straight to
// `gh secret set` on stdin.
import { spawnSync } from "node:child_process";
import { describe, selectGroups } from "./permissions.mjs";

const ENVIRONMENT = "route-spike";
const TOKEN_NAME = "polyphony-route-spike";
const LIFETIME_DAYS = 7;

function bootstrapToken() {
  const t = process.env.CLOUDFLARE_BOOTSTRAP_TOKEN;
  if (!t) throw new Error("CLOUDFLARE_BOOTSTRAP_TOKEN is not set (see FINDING.md, Runbook)");
  return t;
}

async function cf(method, path, body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { authorization: `Bearer ${bootstrapToken()}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const errors = (json.errors ?? []).map((e) => `${e.code} ${e.message}`).join("; ");
    const err = new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${errors}`);
    err.status = res.status;
    throw err;
  }
  return json.result;
}

// Runs gh; `input` goes to stdin and is never echoed.
function gh(args, input) {
  const r = spawnSync("gh", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  if (r.error) throw new Error(`gh: ${r.error.message} (is the GitHub CLI installed and signed in?)`);
  if (r.status !== 0) {
    const err = new Error(`gh ${args.slice(0, 3).join(" ")}: ${r.stderr.trim()}`);
    err.stderr = r.stderr;
    throw err;
  }
  return r.stdout;
}

// The approval gate. With reviewers (the default), every run waits for
// Stephen's approval. GitHub offers required reviewers on private
// repositories only on Enterprise plans, so --no-reviewer keeps the rest
// (main only, environment secrets) and makes merging the spike to main the
// approval. Never drops the reviewer silently: without the flag a refusal
// stops the bootstrap before anything in Cloudflare changes.
function environment(repo, withReviewer) {
  const me = Number(gh(["api", "user", "--jq", ".id"]).trim());
  if (!Number.isInteger(me)) throw new Error("could not read your GitHub user id");
  const settings = {
    wait_timer: 0,
    prevent_self_review: false, // Stephen approves runs from merges he makes
    reviewers: withReviewer ? [{ type: "User", id: me }] : [],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    ...(withReviewer ? { can_admins_bypass: false } : {}),
  };
  try {
    gh(["api", "-X", "PUT", `repos/${repo}/environments/${ENVIRONMENT}`, "--input", "-"], JSON.stringify(settings));
  } catch (e) {
    if (withReviewer && /billing plan|protection rule|422/i.test(e.stderr ?? e.message)) {
      throw new Error(
        `GitHub refused a required reviewer on ${repo}'s ${ENVIRONMENT} environment: on a private repository ` +
          "that needs an Enterprise plan (public repositories have it on every plan).\n" +
          "Nothing in Cloudflare was changed and your bootstrap token is still live. Either:\n" +
          "  - make the repository public, then run this again unchanged; or\n" +
          "  - run it again with --no-reviewer: the run then starts when the spike merges to main,\n" +
          "    so that merge is the approval (main only; needs GitHub Pro or Team for environment secrets).",
      );
    }
    throw e;
  }
  const base = `repos/${repo}/environments/${ENVIRONMENT}/deployment-branch-policies`;
  const policies = JSON.parse(gh(["api", base])).branch_policies ?? [];
  for (const p of policies.filter((p) => !(p.name === "main" && (p.type ?? "branch") === "branch"))) {
    gh(["api", "-X", "DELETE", `${base}/${p.id}`]);
    console.log(`removed deployment policy ${p.name}`);
  }
  if (!policies.some((p) => p.name === "main" && (p.type ?? "branch") === "branch")) {
    gh(["api", "-X", "POST", base, "-f", "name=main", "-f", "type=branch"]);
  }
  console.log(
    withReviewer
      ? `GitHub environment ${ENVIRONMENT}: you are the required reviewer, admins can't bypass, main only`
      : `GitHub environment ${ENVIRONMENT}: main only, no reviewer (merging the spike to main starts the run)`,
  );
}

async function revokeCiTokens() {
  const tokens = [];
  for (let page = 1; page <= 20; page++) {
    const batch = await cf("GET", `/user/tokens?per_page=50&page=${page}`);
    tokens.push(...batch);
    if (batch.length < 50) break;
  }
  for (const t of tokens.filter((t) => t.name === TOKEN_NAME)) {
    await cf("DELETE", `/user/tokens/${t.id}`);
    console.log(`revoked earlier ${TOKEN_NAME} token (${t.id})`);
  }
}

async function setup(zone, repo, withReviewer) {
  const self = await cf("GET", "/user/tokens/verify");
  const zones = await cf("GET", `/zones?name=${encodeURIComponent(zone)}`);
  if (!zones?.length) throw new Error(`zone ${zone} not visible to the bootstrap token (it needs Zone Read on ${zone})`);
  const zid = zones[0].id, account = zones[0].account?.id;
  if (!account) throw new Error(`zone ${zone} has no account id in the API response`);
  const groups = selectGroups(await cf("GET", "/user/tokens/permission_groups"));
  console.log(`CI token ${TOKEN_NAME} will get:\n  ${describe(groups).split("\n").join("\n  ")}`);

  environment(repo, withReviewer);
  // The account id first: if this plan can't hold environment secrets, the
  // bootstrap stops here, before a Cloudflare token exists.
  gh(["secret", "set", "CLOUDFLARE_ACCOUNT_ID", "--env", ENVIRONMENT, "--repo", repo], account);
  await revokeCiTokens();
  const expires = new Date(Date.now() + LIFETIME_DAYS * 86400e3).toISOString().replace(/\.\d+Z$/, "Z");
  const created = await cf("POST", "/user/tokens", {
    name: TOKEN_NAME,
    expires_on: expires,
    policies: [
      { effect: "allow", resources: { [`com.cloudflare.api.account.zone.${zid}`]: "*" }, permission_groups: groups.zone.map(({ id }) => ({ id })) },
      { effect: "allow", resources: { [`com.cloudflare.api.account.${account}`]: "*" }, permission_groups: groups.account.map(({ id }) => ({ id })) },
    ],
  });
  if (!created?.value) throw new Error("token created but no value returned; run bootstrap again");
  console.log(`created ${TOKEN_NAME} (${created.id}), expires ${expires}`);
  gh(["secret", "set", "CLOUDFLARE_API_TOKEN", "--env", ENVIRONMENT, "--repo", repo], created.value);
  console.log(`stored CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the ${ENVIRONMENT} environment`);
  await cf("DELETE", `/user/tokens/${self.id}`);
  console.log("revoked the bootstrap token; nothing left to clean up on your side");
}

async function remove(repo) {
  try {
    gh(["api", "-X", "DELETE", `repos/${repo}/environments/${ENVIRONMENT}`]);
    console.log(`deleted GitHub environment ${ENVIRONMENT} and its secrets`);
  } catch (e) {
    if (!/404|Not Found/i.test(e.stderr ?? e.message)) throw e;
    console.log(`GitHub environment ${ENVIRONMENT} already absent`);
  }
  if (process.env.CLOUDFLARE_BOOTSTRAP_TOKEN) await revokeCiTokens();
  else console.log(`${TOKEN_NAME} expires on its own within ${LIFETIME_DAYS} days of its last bootstrap`);
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === "setup" && (args.length === 2 || (args.length === 3 && args[2] === "--no-reviewer"))) await setup(args[0], args[1], args.length === 2);
  else if (cmd === "remove" && args.length === 1) await remove(args[0]);
  else {
    console.error("usage: node lib/bootstrap.mjs setup <zone> <owner/repo> [--no-reviewer] | remove <owner/repo>");
    process.exit(2);
  }
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
