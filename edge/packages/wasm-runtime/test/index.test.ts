// FU-351: the shared shell over a raw WASM module, which
// @polyphony/counterpoint and @polyphony/fugue adapt to their own limits and
// errors. Each package's own tests run its adapter against the real glue;
// these pin the shared parts against a fake raw module. Run by Node's own
// test runner.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { INTERNAL, Live, MALFORMED, Runtime, checkText, deepFreeze, fail, ok, utf8Length } from "../src/index.ts";

type FakeError = { type: "TooLarge"; detail: { len: number } } | { type: "MalformedInput" } | { type: "Internal" };

class FakeHandle {
  readonly instance: number;
  readonly raw: FakeRaw;
  constructor(raw: FakeRaw) {
    this.raw = raw;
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
  resetThrows = false;
  limits(): string {
    return JSON.stringify({ bytes: { entry: { text: 10 } } });
  }
  echo(s: string): string {
    return JSON.stringify({ ok: true, value: { nested: { s } } });
  }
  refuse(): string {
    return JSON.stringify({ ok: false, error: { type: "TooLarge", detail: { len: 99 } } });
  }
  trap(): string {
    // What a trap in wasm-bindgen's glue throws; Runtime.call catches any throw.
    const e = new Error("unreachable");
    e.name = "RuntimeError";
    throw e;
  }
  __wbg_reset_state(): void {
    this.resets += 1;
    if (this.resetThrows) throw new Error("reset failed");
    this.instance += 1;
  }
}

const tooLarge = (len: number): FakeError => ({ type: "TooLarge", detail: { len } });

describe("utf8Length", () => {
  const encoder = new TextEncoder();
  const samples = ["", "a", "plain ASCII", "é", "ü€", "€", "日本語", "🎵", "a🎵b", "é€🎵x", "\u007f\u0080߿ࠀ￿", "\u{10000}\u{10ffff}"];

  it("equals TextEncoder's byte count for 1-, 2-, 3- and 4-byte characters", () => {
    for (const s of samples) assert.equal(utf8Length(s), encoder.encode(s).length, JSON.stringify(s));
  });

  it("equals TextEncoder's byte count across every UTF-8 width boundary", () => {
    const points = [0x0, 0x7f, 0x80, 0x7ff, 0x800, 0xd7ff, 0xe000, 0xfffd, 0xffff, 0x10000, 0x1f3b5, 0x10ffff];
    for (const a of points) {
      for (const b of points) {
        const s = `${String.fromCodePoint(a)}x${String.fromCodePoint(b)}`;
        assert.equal(utf8Length(s), encoder.encode(s).length, s);
      }
    }
  });
});

describe("checkText", () => {
  const never = (): FakeError => assert.fail("overCap must not be called");

  it("refuses a non-string as MalformedInput, before any cap is looked at", () => {
    for (const bad of [undefined, null, 1, 1n, true, {}, [], () => "x", new String("x")]) {
      assert.deepEqual(checkText<FakeError>(bad, undefined, never, INTERNAL), MALFORMED);
      assert.deepEqual(checkText<FakeError>(bad, 0, never, undefined), MALFORMED);
    }
  });

  it("refuses a lone surrogate as MalformedInput, never replaced, even over the cap", () => {
    for (const bad of ["a\uD800", "\uDFFFb", "\uD800", `${"x".repeat(50)}\uDC00`]) {
      assert.deepEqual(checkText<FakeError>(bad, 4, never, undefined), MALFORMED);
      assert.deepEqual(checkText<FakeError>(bad, undefined, never, INTERNAL), MALFORMED);
    }
  });

  it("leaves a string with no cap to the adapter: accepted, or failed closed", () => {
    assert.equal(checkText<FakeError>("fine é 🎵", undefined, never, undefined), undefined);
    assert.deepEqual(checkText<FakeError>("fine é 🎵", undefined, never, INTERNAL), INTERNAL);
  });

  it("accepts a string at the cap and gives overCap's answer, with the UTF-8 length, one byte over", () => {
    assert.equal(checkText("ééééé", 10, tooLarge, undefined), undefined);
    assert.deepEqual(checkText("éééééé", 10, tooLarge, undefined), tooLarge(12));
    assert.deepEqual(checkText("🎵🎵", 5, tooLarge, undefined), tooLarge(8));
    assert.equal(checkText("abcde", 5, tooLarge, undefined), undefined);
  });

  it("counts a 4-byte character that crosses the cap by its UTF-8 bytes, not its UTF-16 units", () => {
    const cap = 10;
    const over = `${"a".repeat(cap - 3)}🎵`;
    assert.equal(over.length, cap - 1);
    assert.deepEqual(checkText(over, cap, tooLarge, undefined), tooLarge(cap + 1));
    const at = `${"a".repeat(cap - 4)}🎵`;
    assert.equal(checkText(at, cap, never, undefined), undefined);
  });

  it("asks overCap only when the string is over the cap", () => {
    let calls = 0;
    const counted = (len: number): FakeError => {
      calls += 1;
      return tooLarge(len);
    };
    checkText("x".repeat(10), 10, counted, undefined);
    checkText("é".repeat(5), 10, counted, undefined);
    assert.equal(calls, 0);
    checkText("x".repeat(11), 10, counted, undefined);
    assert.equal(calls, 1);
  });
});

describe("ok, fail and deepFreeze", () => {
  it("fail freezes the result and the error all the way down", () => {
    const r = fail<string, FakeError>(tooLarge(3));
    assert.equal(Object.isFrozen(r), true);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(Object.isFrozen(r.error), true);
    assert.equal(r.error.type === "TooLarge" && Object.isFrozen(r.error.detail), true);
  });

  it("ok freezes the result", () => {
    const r = ok(1);
    assert.equal(Object.isFrozen(r), true);
    assert.deepEqual(r, { ok: true, value: 1 });
  });

  it("deepFreeze freezes nested objects and arrays and returns its argument", () => {
    const v = { a: [{ b: 1 }], c: { d: "e" } };
    assert.equal(deepFreeze(v), v);
    for (const x of [v, v.a, v.a[0], v.c]) assert.equal(Object.isFrozen(x), true);
    assert.equal(deepFreeze(null), null);
    assert.equal(deepFreeze("s"), "s");
  });

  it("the shared errors are frozen", () => {
    assert.deepEqual(MALFORMED, { type: "MalformedInput" });
    assert.deepEqual(INTERNAL, { type: "Internal" });
    assert.equal(Object.isFrozen(MALFORMED) && Object.isFrozen(INTERNAL), true);
  });
});

describe("Runtime", () => {
  const logged: unknown[] = [];
  const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const saved = methods.map((m) => console[m]);
  beforeEach(() => {
    logged.length = 0;
    for (const m of methods) console[m] = (...args: unknown[]) => void logged.push(args);
  });
  afterEach(() => {
    methods.forEach((m, i) => {
      console[m] = saved[i] ?? console[m];
    });
  });

  it("reads the module's limits once, deep-frozen", () => {
    const rt = new Runtime<{ bytes: { entry: { text: number } } }, FakeError>(new FakeRaw());
    assert.deepEqual(rt.limits, { bytes: { entry: { text: 10 } } });
    assert.equal(Object.isFrozen(rt.limits.bytes.entry), true);
  });

  it("reads an ok envelope as a deep-frozen value and an error envelope as a deep-frozen error", () => {
    const raw = new FakeRaw();
    const rt = new Runtime<unknown, FakeError>(raw);
    const good = rt.call<{ nested: { s: string } }>(() => raw.echo("hi"));
    assert.deepEqual(good, { ok: true, value: { nested: { s: "hi" } } });
    assert.equal(good.ok && Object.isFrozen(good.value.nested), true);
    const bad = rt.call(() => raw.refuse());
    assert.deepEqual(bad, { ok: false, error: tooLarge(99) });
    assert.equal(!bad.ok && bad.error.type === "TooLarge" && Object.isFrozen(bad.error.detail), true);
  });

  it("gives a trap Internal, resets the module once, and later calls answer with handles rebuilt", () => {
    const raw = new FakeRaw();
    const rt = new Runtime<unknown, FakeError>(raw);
    let builds = 0;
    const handle = rt.live(() => {
      builds += 1;
      return new FakeHandle(raw);
    });
    assert.ok(handle instanceof Live);
    assert.deepEqual(rt.call(() => handle.get().answer()), { ok: true, value: "handle of instance 0" });
    assert.equal(rt.generation, 0);

    assert.deepEqual(rt.call(() => raw.trap()), { ok: false, error: { type: "Internal" } });
    assert.equal(raw.resets, 1);
    assert.equal(rt.generation, 1);

    assert.deepEqual(rt.call(() => raw.echo("after")), { ok: true, value: { nested: { s: "after" } } });
    assert.deepEqual(rt.call(() => handle.get().answer()), { ok: true, value: "handle of instance 1" });
    assert.equal(builds, 2);
    assert.equal(raw.resets, 1);
    assert.deepEqual(logged, []);
  });

  it("gives Internal, never the thrown text, and never re-throws", () => {
    const rt = new Runtime<unknown, FakeError>(new FakeRaw());
    const r = rt.call(() => {
      throw new Error("input was: secret");
    });
    assert.deepEqual(r, { ok: false, error: { type: "Internal" } });
    assert.equal(JSON.stringify(r).includes("secret"), false);
    assert.deepEqual(logged, []);
  });

  it("still gives Internal and moves to a new generation when the reset itself throws", () => {
    const raw = new FakeRaw();
    raw.resetThrows = true;
    const rt = new Runtime<unknown, FakeError>(raw);
    assert.deepEqual(rt.call(() => raw.trap()), { ok: false, error: { type: "Internal" } });
    assert.equal(raw.resets, 1);
    assert.equal(rt.generation, 1);
    assert.deepEqual(logged, []);
  });

  it("gives Internal when the answer isn't an envelope, without resetting", () => {
    const raw = new FakeRaw();
    const rt = new Runtime<unknown, FakeError>(raw);
    for (const text of ["not json", "null", "1", JSON.stringify({ value: 1 }), JSON.stringify({ ok: true }), JSON.stringify({ ok: false }), JSON.stringify({ ok: false, error: { type: 1 } }), JSON.stringify({ ok: false, error: null })]) {
      assert.deepEqual(rt.call(() => text), { ok: false, error: { type: "Internal" } }, text);
    }
    assert.equal(raw.resets, 0);
    assert.equal(rt.generation, 0);
  });
});
