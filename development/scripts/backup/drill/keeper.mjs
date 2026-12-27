// The process that keeps the terminal while the drill runs in another one.
// However the drill ends, a crash and `kill -9` included, this one is still
// there to delete the folder, throw away what is still being pasted and give
// the shell its terminal back. So it loads nothing but Node's own modules.
import { fork } from "node:child_process";
import { rmSync } from "node:fs";
import { openTerminal } from "./terminal.mjs";

/** How long the drill may take to clean up once it is told to stop; `gh` or a build may be holding it up. */
const PATIENCE_MS = 5000;

/** Runs `script` (a path) in a process of its own and answers its questions from this terminal -> the exit code. */
export async function keepTerminal(script, args) {
  let stopping = false;
  let folder = null;
  let child = null;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    child?.kill("SIGTERM");
    setTimeout(() => child?.kill("SIGKILL"), PATIENCE_MS).unref();
  };
  // Before anything slow is started: a key pasted early must not show.
  const terminal = openTerminal({ input: process.stdin, output: process.stdout, interrupted: stop });
  // A closed window ends in errors when written to; none of them may end this process early.
  for (const e of ["SIGINT", "SIGTERM", "SIGHUP", "uncaughtException", "unhandledRejection"]) process.on(e, stop);
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {});
  try {
    // A group of its own, so that what it started can be ended with it.
    child = fork(script, args, { detached: true, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    child.on("message", async (m) => {
      if (m.folder !== undefined) folder = m.folder;
      if (m.ask === undefined) return;
      const reply = await terminal.ask(m.ask).then((answer) => ({ answer }), () => ({ stopped: true }));
      if (child.connected) child.send(reply, () => {});
    });
    const code = await new Promise((resolve) => {
      child.on("error", () => resolve(null));
      child.on("exit", resolve);
    });
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Nothing was left of it, as it should be.
    }
    if (folder !== null) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    if (code === null) console.error(`Stopped: the drill was ended from outside.${folder === null ? "" : "\nDeleted: the scratch site and everything that was opened."}`);
    return stopping ? 130 : (code ?? 2);
  } catch {
    console.error(`Stopped: the drill couldn't be started, or this couldn't be deleted: ${folder ?? "(it had opened nothing)"}`);
    return 2;
  } finally {
    await terminal.close();
  }
}

/** The terminal as the drill's own process sees it. An answer is { answer } or { stopped }. */
export const askKeeper = () => ({
  ask: (text) =>
    new Promise((resolve) => {
      process.once("message", resolve);
      process.send({ ask: text });
    }),
  folder: (path) => process.send({ folder: path }),
});
