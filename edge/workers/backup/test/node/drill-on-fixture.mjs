// The real drill's command, as restore-drill.mjs starts it, but reading a
// made-up night from the folder it is given in place of GitHub, Cloudflare
// and the live site. `<how>@<words>` as a second argument makes it crash
// that way once a question with those words is open.
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { askKeeper, keepTerminal } from "../../../../../development/scripts/backup/drill/keeper.mjs";
import { run } from "../../../../../development/scripts/backup/drill/run.mjs";

const CRASHES = {
  throw: () => {
    throw new Error("kohlrabi");
  },
  reject: () => void Promise.reject(new Error("kohlrabi")),
  kill: () => process.kill(process.pid, "SIGKILL"),
};

async function drill([from, crash = "@"]) {
  console.log(`STARTED ${process.pid}.`);
  const [how, words] = crash.split("@");
  const keeper = askKeeper();
  const ask = (text) => {
    if (how !== "" && text.includes(words)) setTimeout(CRASHES[how], 300);
    return keeper.ask(text);
  };
  const night = JSON.parse(readFileSync(join(from, "night.json"), "utf8"));
  const files = new Map(night.files.map(([k, v]) => [k, new Uint8Array(Buffer.from(v, "base64"))]));
  const sources = {
    preflight: async () => ({ gaps: [], vars: night.vars, bucket: { list: async () => new Map([...files].map(([k, v]) => [k, v.length])), get: async (k) => files.get(k) ?? null } }),
    build: (out) => cpSync(night.bundles, out, { recursive: true }),
    liveHome: async () => night.liveHome,
  };
  return run([], { terminal: { ...keeper, ask }, sources });
}

const args = process.argv.slice(2);
if (process.send === undefined) process.exitCode = await keepTerminal(import.meta.filename, args);
else process.exit(await drill(args));
