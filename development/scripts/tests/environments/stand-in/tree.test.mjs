// FU-1019: the guard's output tests look for private settings in the whole
// environment of each command, which also holds this machine's own folders. A
// folder with one of the made-up numbers in its name failed them on every run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { REPO, fakePnpm, jobEnv, marks, privateSettings, runTo, shown } from "./tree.mjs";

const SETTINGS = privateSettings("a");
const MACHINE = ["PATH", "HOME", "TMPDIR"];

/** Runs `use` on a machine whose three variables each name a folder that holds `mark`. */
async function onMachineNamed(mark, use) {
  const before = Object.fromEntries(MACHINE.map((k) => [k, process.env[k]]));
  mkdirSync(join(REPO, "target"), { recursive: true });
  const root = mkdtempSync(join(REPO, "target/stand-in-"));
  Object.assign(process.env, { PATH: `/odd/x${mark}y:${before.PATH}`, HOME: `/odd/x${mark}y`, TMPDIR: `/odd/x${mark}y/` });
  try {
    await use(fakePnpm(root));
  } finally {
    for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    rmSync(root, { recursive: true, force: true });
  }
}

/** The marks shown in the environment a command was recorded with. */
async function recorded(fake, extra = {}) {
  fake.clear();
  const { status, out } = await runTo("pnpm", ["--config", "/dev/null"], { env: jobEnv({}, undefined, { PATH: fake.path, ...extra }), cwd: REPO });
  assert.equal(status, 0, out);
  const [call] = fake.calls();
  return shown(JSON.stringify(call.env), SETTINGS);
}

test("given a machine whose own folders have a marked number in their names, a recorded environment shows no mark", async () => {
  for (const mark of marks(SETTINGS)) await onMachineNamed(mark, async (fake) => assert.deepEqual(await recorded(fake), [], mark));
});

test("security: given a private setting in any variable of a recorded environment, the machine's own included, it is still found", async () => {
  const [mark, inFolder] = marks(SETTINGS);
  await onMachineNamed(inFolder, async (fake) => {
    const names = Object.keys(jobEnv({}));
    assert.ok(MACHINE.every((k) => names.includes(k)));
    for (const name of [...names, "A_NEW_NAME"]) {
      const own = name === "PATH" ? fake.path : (jobEnv({})[name] ?? "");
      assert.deepEqual(await recorded(fake, { [name]: `${own}:${mark}s` }), [mark], `${name}, after its own value`);
      if (name === "PATH") continue; // The fake pnpm comes first on it.
      assert.deepEqual(await recorded(fake, { [name]: mark }), [mark], `${name}, in place of its own value`);
    }
  });
});
