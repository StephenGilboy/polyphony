// KIT-0001: the Release file's judge through the package. Every case in
// fixtures/release_parity.json (written by counterpoint's release_parity test
// from native Rust) must give the same JSON here; then what only this side
// can get wrong: text in place of bytes, size before copying, and an accepted
// address read back by the runtime's own URL.
import { MAX_RELEASE_BYTES, type Release, checkRelease } from "@polyphony/counterpoint";
import { describe, expect, it, vi } from "vitest";
import { Runtime } from "../src/runtime";
import parity from "./fixtures/release_parity.json";
import { errorOf, value } from "./helpers";

type Case = { name: string; text?: string; bytes?: number[]; out: { ok: boolean; value?: Release } };
const cases = parity as unknown as Case[];

// The length of every file that crosses into WASM.
const seen = vi.hoisted(() => ({ lengths: [] as number[] }));

vi.mock("../wasm/counterpoint_wasm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../wasm/counterpoint_wasm.js")>();
  return {
    ...actual,
    check_release(bytes: Uint8Array): string {
      seen.lengths.push(bytes.length);
      return actual.check_release(bytes);
    },
  };
});

const encoder = new TextEncoder();
const bytesOf = (c: Case): Uint8Array => (c.text === undefined ? Uint8Array.from(c.bytes ?? []) : encoder.encode(c.text));

function goodText(): string {
  const text = cases.find((c) => c.name === "good")?.text;
  if (text === undefined) throw new Error("no good case");
  return text;
}

/** The good file with its addresses and links replaced. */
function reaching(addresses: string[], links: string[]): Uint8Array {
  return encoder.encode(JSON.stringify({ ...(JSON.parse(goodText()) as object), addresses, links }));
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("checkRelease", () => {
  it("gives native Counterpoint's answer for every file, good or bad", () => {
    expect(cases.length).toBeGreaterThan(20);
    for (const c of cases) {
      expect(JSON.parse(JSON.stringify(checkRelease(bytesOf(c)))), c.name).toEqual(c.out);
    }
  });

  it("gives the SHA-256 of the file's exact bytes as its fingerprint", async () => {
    for (const c of cases.filter((c) => c.out.ok)) {
      expect(value(checkRelease(bytesOf(c))).fingerprint, c.name).toBe(await sha256(bytesOf(c)));
    }
  });

  it("reads only its own part of a larger buffer, and leaves the bytes as they were", () => {
    const good = encoder.encode(goodText());
    const larger = new Uint8Array(good.length + 20).fill(0xff);
    larger.set(good, 10);
    const part = larger.subarray(10, 10 + good.length);
    expect(value(checkRelease(part))).toEqual(value(checkRelease(good)));
    expect(part).toEqual(good);
  });

  it("answers with a Release nobody can change afterwards", () => {
    const release = value(checkRelease(encoder.encode(goodText())));
    for (const part of [release, release.manifest, release.scopes, release.scopes[0], release.addresses, release.files[0]]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
  });
});

describe("security: what reaches the judge", () => {
  it("is never text, which may not be the file's own bytes", () => {
    seen.lengths.length = 0;
    const buffer = encoder.encode(goodText()).buffer;
    for (const x of [goodText(), "", undefined, null, {}, [123], buffer, new Uint16Array(4), new DataView(buffer)]) {
      expect(errorOf(checkRelease(x as unknown as Uint8Array)).type).toBe("MalformedInput");
    }
    expect(seen.lengths).toEqual([]);
  });

  it("is refused by its length before it is copied, and a file at the limit is read", () => {
    seen.lengths.length = 0;
    const len = MAX_RELEASE_BYTES + 1;
    expect(errorOf(checkRelease(new Uint8Array(len)))).toEqual({ type: "ReleaseTooLarge", detail: { len } });
    expect(seen.lengths).toEqual([]);
    const longest = encoder.encode(goodText().padEnd(MAX_RELEASE_BYTES));
    expect(longest.length).toBe(MAX_RELEASE_BYTES);
    expect(value(checkRelease(longest)).name).toBe("Garden log");
    expect(seen.lengths).toEqual([MAX_RELEASE_BYTES]);
  });

  it("is refused when Rust gives no limit", () => {
    const rt = new Runtime({ limits: () => "{}", __wbg_reset_state: () => {} });
    expect(rt.checkRelease(new Uint8Array(3))).toEqual({ type: "ReleaseTooLarge", detail: { len: 3 } });
  });
});

describe("security: an accepted address, read by the runtime's own URL", () => {
  // What approval shows is what a call is held to, only if the parser that
  // makes the call changes nothing.
  const addresses = [
    "1.a1/",
    "a.example/.../",
    "a.example/.well-known/",
    "a.example/A-b_c~d/v1.2/",
    "api.weather.example/v1/",
    "seeds.example.com/",
    `${"a".repeat(63)}.example/`,
    "x--y.co/",
  ].sort();

  it("comes back unchanged, on the host it names, with nothing else in it", () => {
    const release = value(checkRelease(reaching(addresses, [])));
    expect(release.addresses).toEqual(addresses);
    for (const address of release.addresses) {
      const url = new URL(`https://${address}`);
      expect(url.href).toBe(`https://${address}`);
      expect(url.host).toBe(address.slice(0, address.indexOf("/")));
      expect([url.username, url.password, url.port, url.search, url.hash]).toEqual(["", "", "", "", ""]);
    }
  });

  it("holds for a link's host", () => {
    const links = ["a.example", "example.com", "x--y.co"];
    for (const link of value(checkRelease(reaching([], links))).links) {
      expect(new URL(`https://${link}`).href).toBe(`https://${link}/`);
    }
  });

  it("and what that parser would rewrite is refused", () => {
    for (const host of ["0x7f.1", "127.1", "EXAMPLE.com", "ex\u00adample.com", "example\u3002com", "b\u00fccher.example"]) {
      expect(new URL(`https://${host}/`).host, host).not.toBe(host);
      expect(errorOf(checkRelease(reaching([`${host}/`], []))).type, host).toBe("InvalidRelease");
    }
    for (const path of ["a/../", "a/./", "%2e%2e/", "a b/", "a\\b/", "\u00e9/"]) {
      expect(new URL(`https://a.example/${path}`).href, path).not.toBe(`https://a.example/${path}`);
      expect(errorOf(checkRelease(reaching([`a.example/${path}`], []))).type, path).toBe("InvalidRelease");
    }
  });
});
