// Runs the whole kit on this machine, with nothing on Cloudflare.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { forgetRun, makeKeys, runDir, wranglerBin, wranglerEnv, writeConfigs, writeState } from "./shared.mjs";

forgetRun();
const keys = await makeKeys();
const origins = { segue: "http://localhost:8801", service: "http://localhost:8802", collector: "http://localhost:8803" };
writeConfigs({ keys, origins, local: true, dbIds: { one: "one", two: "two", spare: "spare" } });
writeState({ local: true, keys, origins });

const children = [];
const start = (port, parts, inspector) => {
  const args = ["dev", ...parts.flatMap((p) => ["-c", join(runDir, `${p}.json`)]), "--port", String(port), "--inspector-port", String(inspector), "--persist-to", join(runDir, `data-${port}`), "--show-interactive-dev-session=false"];
  const child = spawn(wranglerBin, args, { cwd: runDir, env: wranglerEnv(), stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { log = (log + d).slice(-4000); });
  children.push({ child, log: () => log });
};
start(8803, ["collector"], 9803);
start(8802, ["service"], 9802);
start(8801, ["segue", "copies"], 9801);
let code = 1;
try {
  for (const origin of Object.values(origins)) {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) { up = await fetch(origin + "/ledger").then(() => true, () => false); if (!up) await new Promise((r) => setTimeout(r, 500)); }
    if (!up) throw new Error(`${origin} did not start\n${children.map((c) => c.log()).join("\n")}`);
  }
  const check = spawn(process.execPath, [join(import.meta.dirname, "check.mjs"), ...process.argv.slice(2)], { stdio: "inherit" });
  code = await new Promise((r) => check.on("exit", r));
  if (code && process.env.KIT_LOGS) console.log(children.map((c) => c.log()).join("\n---\n"));
} finally {
  for (const { child } of children) try { process.kill(-child.pid); } catch { /* already gone */ }
}
process.exit(code);
