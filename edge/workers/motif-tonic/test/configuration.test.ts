// A fault of Counterpoint's own while Tonic's publish keys load: Tonic says
// that it may pass, so the next call builds the configuration again
// (KIT-0002). In a file of its own, because it replaces the module.
import { beforeEach, expect, it, vi } from "vitest";
import { callLogged, publish, reset, sampleDoc, servedVersion, tonicWith } from "./fixtures/world.ts";
import { PUBLISH_LABEL } from "../src/shell/profile-store.ts";
import { REFUSED } from "./helpers.ts";

const fault = vi.hoisted(() => ({ left: 0 }));
vi.mock("@polyphony/counterpoint", async (original) => {
  const real = await original<typeof import("@polyphony/counterpoint")>();
  return {
    ...real,
    createVerifyingKeys: async (...args: Parameters<typeof real.createVerifyingKeys>) =>
      args[0] === PUBLISH_LABEL && fault.left-- > 0 ? { ok: false, error: { type: "Internal" } } : real.createVerifyingKeys(...args),
  };
});

beforeEach(reset);

it("given it fails once, the call is refused with its name in the log, and the next one is answered", async () => {
  const version = await publish(sampleDoc());
  const tonic = tonicWith();
  fault.left = 1;
  const first = await callLogged(tonic, "tonic.profile");
  expect(first.result).toEqual(REFUSED);
  expect(first.line).toMatchObject({ outcome: "refused", reason: "config:publish-keys:Internal" });
  const second = await callLogged(tonic, "tonic.profile");
  expect(servedVersion(second.result)).toBe(version);
});
