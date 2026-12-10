// FU-351 review round 1: a named limit whose cap is missing from Rust's
// limits() fails closed with that limit's TooLarge error, as before the
// shared runtime, and the string never reaches the binding.
import { describe, expect, it } from "vitest";
import { Runtime } from "../src/runtime";

class NoCapsRaw {
  calls = 0;
  limits(): string {
    return JSON.stringify({});
  }
  echo(s: string): string {
    this.calls += 1;
    return JSON.stringify({ ok: true, value: s });
  }
  __wbg_reset_state(): void {}
}

describe("a named limit with no cap from Rust", () => {
  it("is refused with the limit's TooLarge error and the binding is not called", () => {
    const raw = new NoCapsRaw();
    const rt = new Runtime(raw);
    const x = "x".repeat(10_000);
    const problem = rt.check(x, "manifest");
    const result = problem === undefined ? rt.call<string>(() => raw.echo(x)) : undefined;
    expect(problem).toEqual({ type: "ManifestTooLarge", detail: { len: 10_000 } });
    expect(rt.check("é🎵", "email")).toEqual({ type: "EmailTooLong", detail: { len: 6 } });
    expect(result).toBeUndefined();
    expect(raw.calls).toBe(0);
  });

  it("still accepts a well-formed string when no limit is named", () => {
    const rt = new Runtime(new NoCapsRaw());
    expect(rt.check("fine é 🎵")).toBeUndefined();
  });
});
