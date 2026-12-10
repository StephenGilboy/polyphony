// Reads one Access service token's pair from the staging root's outputs
// (INFRA-0005), for development/scripts/infra/access-token.sh. Values go
// only to the caller's destination; no error ever carries one.
//
// Usage (tofu output -json on stdin):
//   node access-tokens.mjs ci --github-env <file>   masks, then appends to <file>
//   node access-tokens.mjs <ci|owner|canary> --tty  prints the pair as headers
//   node access-tokens.mjs agent --tty                prints the agents' cloud
//                                                     environment variable lines (D-285)
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const TOKENS = ["ci", "owner", "agent", "canary"];

/** { client_id, client_secret } of one token from `tofu output -json`. */
export function selectPair(outputs, name) {
  const all = outputs?.access_secrets?.value;
  if (!all || typeof all !== "object") throw new Error("the staging state has no access_secrets output (has the access module been applied?)");
  if (!TOKENS.includes(name)) throw new Error(`unknown token: the tokens are ${TOKENS.join(", ")}`);
  const p = all[name];
  if (!p || typeof p.client_id !== "string" || typeof p.client_secret !== "string" || !p.client_id || !p.client_secret) throw new Error(`the ${name} token has no client id and secret in access_secrets`);
  return { client_id: p.client_id, client_secret: p.client_secret };
}

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Staging's host from `tofu output -json` (the access module's facts). */
export function stagingHost(outputs) {
  const host = outputs?.access_facts?.value?.host;
  if (typeof host !== "string" || !HOST.test(host)) throw new Error("the staging state has no readable host in access_facts");
  return host;
}

/** The lines the Owner pastes into the agents' cloud environment variables. */
export function agentEnvLines(pair, host) {
  if (!safe(pair.client_id) || !safe(pair.client_secret)) throw new Error("a token value is empty or holds a line break; refusing to print it");
  return [`CF_ACCESS_CLIENT_ID=${pair.client_id}`, `CF_ACCESS_CLIENT_SECRET=${pair.client_secret}`, `POLYPHONY_STAGING_HOST=${host}`];
}

const safe = (v) => typeof v === "string" && v.length > 0 && !/[\r\n\0]/.test(v);

/** The ::add-mask:: commands, and the $GITHUB_ENV lines they protect. */
export function githubEnvLines(pair) {
  if (!safe(pair.client_id) || !safe(pair.client_secret)) throw new Error("a token value is empty or holds a line break; refusing to write it");
  return {
    mask: [`::add-mask::${pair.client_id}`, `::add-mask::${pair.client_secret}`],
    env: `CF_ACCESS_CLIENT_ID=${pair.client_id}\nCF_ACCESS_CLIENT_SECRET=${pair.client_secret}\n`,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [name, mode, file] = process.argv.slice(2);
  try {
    let outputs;
    try { outputs = JSON.parse(readFileSync(0, "utf8")); } catch { throw new Error("tofu's outputs could not be read"); }
    const pair = selectPair(outputs, name);
    if (mode === "--github-env") {
      if (name !== "ci" || !file) throw new Error("--github-env is for the ci token, with a file");
      const { mask, env } = githubEnvLines(pair);
      for (const m of mask) console.log(m);
      appendFileSync(file, env);
    } else if (mode === "--tty" && name === "agent") {
      const lines = agentEnvLines(pair, stagingHost(outputs));
      console.log("agents' token (polyphony-agent-staging), for the agents' cloud environment variables (Project settings, Cloud environment); shown again only by re-running this:");
      for (const l of lines) console.log(l);
    } else if (mode === "--tty") {
      console.log(`${name} token (polyphony-${name}-staging), for an MCP client's headers:`);
      console.log(`CF-Access-Client-Id: ${pair.client_id}`);
      console.log(`CF-Access-Client-Secret: ${pair.client_secret}`);
    } else throw new Error("usage: access-tokens.mjs <token> --github-env <file> | --tty");
  } catch (e) {
    console.error(`access-token: ${e.message}`);
    process.exit(1);
  }
}
