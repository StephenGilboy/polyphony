// The class a Motif extends, over real service bindings (KIT-0002): what
// answers, and what can't be written.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { describe, expect, it, vi } from "vitest";
import { motifWorker } from "../src/index.ts";
import { garden } from "./fixtures/garden.ts";
import { BrokenManifest, GardenMotif, Leaky, watered } from "./fixtures/worker.ts";
import { REFUSED, binding, callAs, claimsNow, publicNames, result, text } from "./testing.ts";

const claims = () => claimsNow({ audience: "garden", scopes: ["garden:read"] });

describe("given a Motif's class over a service binding", () => {
  it("answers the inherited manifest and call", async () => {
    const motif = binding("GardenMotif");
    expect(JSON.parse(await motif.manifest())).toEqual(garden.manifest(CONTRACT_VERSION));
    expect(await callAs(motif, claims(), "garden.beds", "{}")).toEqual(text("garden.beds"));
    expect(result(await motif.call("", "garden.beds", "{}"))).toEqual(REFUSED);
  });

  it("answers before the work a Tool leaves for later has ended, and that work still ends", async () => {
    expect(await callAs(binding("SlowMotif"), claims(), "garden.beds", "{}")).toEqual({ kind: "ok", content: [] });
    expect(watered.done).toBe(false);
    await vi.waitFor(() => expect(watered.done).toBe(true), { timeout: 5_000 });
  });

  it("security: reaches nothing else, the Motif's own functions included", async () => {
    expect(publicNames(GardenMotif)).toEqual(["call", "manifest"]);
    const motif = binding("GardenMotif") as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const name of ["runTool", "parseArgs", "admit", "configure", "definition", "environments", "handleCall", "env"]) {
      await expect((async () => motif[name]?.({ tool: "garden.beds" }))(), name).rejects.toThrow();
    }
  });

  it("security: a manifest that throws gives its caller no message of the Motif's", async () => {
    const e = await binding("BrokenManifest").manifest().then(() => undefined, (error: unknown) => error as Error & { note?: unknown });
    expect(e?.message).toBe("no manifest");
    expect(e?.note).toBeUndefined();
    expect(publicNames(BrokenManifest)).toEqual(["call", "manifest"]);
  });
});

describe("security: given a class with more than the two", () => {
  it("then the class test's helper names every one: inherited, a getter, fetch", async () => {
    expect(publicNames(Leaky)).toEqual(["call", "fetch", "manifest", "peek", "size"]);
    // Why it matters: it answers with no claims at all.
    const leaky = binding("Leaky") as unknown as { peek(): Promise<string>; size: Promise<string> };
    expect(await leaky.peek()).toBe("peek");
    expect(await leaky.size).toBe("size");
  });

  it("refuses to judge a class that isn't an entrypoint", () => {
    expect(() => publicNames(class {})).toThrow("not a WorkerEntrypoint");
  });
});

describe("security: given a Motif that defines its own call", () => {
  it("then it doesn't compile", () => {
    class Own extends motifWorker(garden) {
      // @ts-expect-error a method can't replace the pipeline's call
      async call(): Promise<string> {
        return "unchecked";
      }
    }
    class Got extends motifWorker(garden) {
      // @ts-expect-error nor can a getter
      get call(): () => Promise<string> {
        return async () => "unchecked";
      }
    }
    expect([Own, Got].map((c) => publicNames(c))).toEqual([["call", "manifest"], ["call", "manifest"]]);
  });
});
