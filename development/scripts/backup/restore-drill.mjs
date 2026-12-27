// The restore drill's command. It only reads from Cloudflare and GitHub, and
// everything it opens stays in one private folder on this machine, deleted
// when it ends. The runbook is restore-drill.md.
//
//   node development/scripts/backup/restore-drill.mjs --rehearse   a made-up site and throwaway keys
//   node development/scripts/backup/restore-drill.mjs --check      what this machine lacks for the real one
//   node development/scripts/backup/restore-drill.mjs --try-paste  shows that this terminal hides what is pasted
//   node development/scripts/backup/restore-drill.mjs              production's newest copies; asks for the recovery key
import { join } from "node:path";
import { keepTerminal } from "./drill/keeper.mjs";
import { run } from "./drill/run.mjs";

const args = process.argv.slice(2);
process.exitCode = process.stdin.isTTY ? await keepTerminal(join(import.meta.dirname, "drill/child.mjs"), args) : await run(args, { terminal: null });
