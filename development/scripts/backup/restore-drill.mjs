// The restore drill's command. It only reads from Cloudflare and GitHub, and
// everything it opens stays in one private folder on this machine, deleted
// when it ends. The runbook is restore-drill.md.
//
//   node development/scripts/backup/restore-drill.mjs --rehearse   a made-up site and throwaway keys
//   node development/scripts/backup/restore-drill.mjs --check      what this machine lacks for the real one
//   node development/scripts/backup/restore-drill.mjs --try-paste  shows that this terminal hides what is pasted
//   node development/scripts/backup/restore-drill.mjs              production's newest copies; asks for the recovery key
import { openTerminal } from "./drill/terminal.mjs";

const args = process.argv.slice(2);
let terminal = null;
let stop = () => process.exit(130);
// Before anything slow is even loaded: a key pasted early must not show.
if ((args.length === 0 || args[0] === "--try-paste") && process.stdin.isTTY) terminal = openTerminal({ input: process.stdin, output: process.stdout, interrupted: () => stop() });
const { runCommand } = await import("./drill/command.mjs");
process.exitCode = await runCommand(args, { terminal, onStop: (f) => (stop = f) });
