// Loads the drill and runs it. The packages it needs may be missing or too
// old, and then it says which commands install them, not Node's stack trace.

/** -> the exit code. `options` are runCommand's. */
export async function run(args, options) {
  let command;
  try {
    command = await import("./command.mjs");
  } catch (e) {
    // Nothing has been asked or opened yet, so the first line of the error is safe to show.
    console.error(`Stopped: the drill can't be loaded by Node ${process.version}: ${String(e?.message).split("\n")[0]}
Install what it needs, then try again:
  development/scripts/check.sh --only fetch
  development/scripts/check.sh --only tools
  development/scripts/check.sh --only edge-wasm`);
    return 2;
  }
  return command.runCommand(args, options);
}
