// The drill itself, started by the process that keeps the terminal.
import { askKeeper } from "./keeper.mjs";
import { run } from "./run.mjs";

process.exit(await run(process.argv.slice(2), { terminal: askKeeper() }));
