// A configuration that fails once (KIT-0002): the next call tries again,
// where Antiphon used to refuse every call until its isolate ended.
import { beforeEach, expect, it } from "vitest";
import { direct, envWith } from "./fixtures/direct.ts";
import { reset, written } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(() => reset());

it("given it throws once, the call is refused with nothing written, and the next one is answered", async () => {
  const env = envWith();
  const { DB } = env;
  let reads = 0;
  Object.defineProperty(env, "DB", {
    get() {
      if (reads++ === 0) throw new Error("not yet");
      return DB;
    },
  });
  const lines = await logsOf(async () => {
    expect(await direct(env, "antiphon.intake", { category: "speaking" })).toEqual(REFUSED);
    expect(await written()).toBe(0);
    expect((await direct(env, "antiphon.intake", { category: "speaking" })).kind).toBe("ok");
  });
  expect(lines.map((l) => (JSON.parse(l) as { reason: unknown }).reason)).toEqual(["config:exception", null]);
  expect(reads).toBe(2);
});
