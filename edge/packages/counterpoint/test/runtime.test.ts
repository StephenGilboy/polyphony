// CTR-0003 security 2, the trap path: the shell over a raw module that traps
// on demand (a stand-in for wasm-bindgen's glue, whose reset the build's
// spike proved on the real module). No input is meant to cause a trap,
// since nothing in Rust panics; this is the bug path.
import { describe, expect, it } from "vitest";
import { Runtime } from "../src/runtime";

class FakeHandle {
  instance: number;
  constructor(readonly raw: FakeRaw) {
    this.instance = raw.instance;
  }
  answer(): string {
    if (this.instance !== this.raw.instance) throw new Error("Invalid stale object from previous Wasm instance");
    return JSON.stringify({ ok: true, value: `handle of instance ${this.instance}` });
  }
}

class FakeRaw {
  instance = 0;
  resets = 0;
  limits(): string {
    return JSON.stringify({ max_manifest_bytes: 10, max_signed_claims_bytes: 5, contract_version: "0.1.0" });
  }
  echo(s: string): string {
    return JSON.stringify({ ok: true, value: s });
  }
  trap(): string {
    throw new WebAssembly.RuntimeError("unreachable");
  }
  __wbg_reset_state(): void {
    this.instance += 1;
    this.resets += 1;
  }
}

describe("security: a WASM trap", () => {
  it("gives that call Internal, resets the module, and later calls answer with handles rebuilt", () => {
    const raw = new FakeRaw();
    const rt = new Runtime(raw);
    let builds = 0;
    const handle = rt.live(() => {
      builds += 1;
      return new FakeHandle(raw);
    });
    expect(rt.call(() => handle.get().answer())).toEqual({ ok: true, value: "handle of instance 0" });

    expect(rt.call(() => raw.trap())).toEqual({ ok: false, error: { type: "Internal" } });
    expect(raw.resets).toBe(1);

    expect(rt.call(() => raw.echo("after"))).toEqual({ ok: true, value: "after" });
    expect(rt.call(() => handle.get().answer())).toEqual({ ok: true, value: "handle of instance 1" });
    expect(builds).toBe(2);
  });

  it("gives Internal, never the thrown text, and never re-throws", () => {
    const raw = new FakeRaw();
    const rt = new Runtime(raw);
    const r = rt.call(() => {
      throw new Error("input was: secret");
    });
    expect(r).toEqual({ ok: false, error: { type: "Internal" } });
    expect(JSON.stringify(r)).not.toContain("secret");
  });

  it("gives Internal when the answer isn't an envelope", () => {
    const rt = new Runtime(new FakeRaw());
    expect(rt.call(() => "not json")).toEqual({ ok: false, error: { type: "Internal" } });
    expect(rt.call(() => JSON.stringify({ value: 1 }))).toEqual({ ok: false, error: { type: "Internal" } });
  });
});

describe("security: strings refused before they are copied into WASM", () => {
  it("refuses a non-string or a lone surrogate as MalformedInput", () => {
    const rt = new Runtime(new FakeRaw());
    for (const bad of [undefined, null, 1, {}, "a\uD800", "\uDFFFb"]) {
      expect(rt.check(bad)).toEqual({ type: "MalformedInput" });
    }
    expect(rt.check("fine é 🎵")).toBeUndefined();
  });

  it("refuses a string over its limit with the UTF-8 length WASM would report", () => {
    const rt = new Runtime(new FakeRaw());
    expect(rt.check("ééééé", "manifest")).toBeUndefined();
    expect(rt.check("éééééé", "manifest")).toEqual({ type: "ManifestTooLarge", detail: { len: 12 } });
    expect(rt.check("🎵🎵", "claims")).toEqual({ type: "ClaimsTooLarge", detail: { len: 8 } });
    expect(rt.check("abcde", "claims")).toBeUndefined();
  });
});
