// CTR-0008: Motif views through the package. Every case in
// fixtures/view_parity.json (written by counterpoint's view_parity test from
// native Rust) is run through its export and must give the same JSON; then
// the edge's own refusals (size before copying, proven by watching the raw
// export, and inputs that can't reach Rust).
import { CONTRACT_VERSION, type UiResource, type ViewSpec, checkUiResource, resolveView, viewDigest } from "@polyphony/counterpoint";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import parity from "./fixtures/view_parity.json";
import { errorOf, value } from "./helpers";

type Case = Record<string, unknown> & { out: unknown };

// Every resource's length that crosses into WASM through check_ui_resource.
const seen = vi.hoisted(() => ({ resourceLengths: [] as number[] }));

vi.mock("../wasm/counterpoint_wasm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../wasm/counterpoint_wasm.js")>();
  return {
    ...actual,
    check_ui_resource(resource: string, manifest: string, requested: string): string {
      seen.resourceLengths.push(resource.length);
      return actual.check_ui_resource(resource, manifest, requested);
    },
  };
});

function plain(x: unknown): unknown {
  return JSON.parse(JSON.stringify(x));
}

describe("parity with native Counterpoint, one case list per export", () => {
  it("checkUiResource", () => {
    for (const c of parity.check_ui_resource as Case[]) {
      const r = checkUiResource(c.resource as string, c.manifest as string, c.requested as string);
      expect(plain(r)).toEqual(c.out);
    }
  });

  it("resolveView", () => {
    for (const c of parity.resolve_view as Case[]) {
      const r = resolveView(c.manifests as string[], c.scopes as string, c.uri as string);
      expect(plain(r)).toEqual(c.out);
    }
  });

  it("viewDigest", () => {
    for (const c of parity.view_digest as Case[]) {
      expect(plain(viewDigest(c.html as string))).toEqual(c.out);
    }
  });
});

describe("the view contract at the edge", () => {
  it("speaks Contract version 0.2.0", () => {
    expect(CONTRACT_VERSION).toBe("0.2.0");
  });

  it("gives the checked resource and the view in Counterpoint's generated types", () => {
    const accepted = parity.check_ui_resource[0] as Case;
    const r = value(checkUiResource(accepted.resource as string, accepted.manifest as string, accepted.requested as string));
    expectTypeOf(r).toEqualTypeOf<UiResource>();
    expect(r.mimeType).toBe("text/html;profile=mcp-app");
    expect(Object.isFrozen(r)).toBe(true);
    const found = (parity.resolve_view as Case[]).find((c) => (c.out as { ok: boolean }).ok)!;
    const v = value(resolveView(found.manifests as string[], found.scopes as string, found.uri as string));
    expectTypeOf(v).toEqualTypeOf<ViewSpec>();
    expect(v.uri).toBe(found.uri);
  });

  it("refuses a resource over the size limit before copying it into WASM", () => {
    const accepted = parity.check_ui_resource[0] as Case;
    const huge = "x".repeat(4 * 1024 * 1024);
    seen.resourceLengths.length = 0;
    const e = errorOf(checkUiResource(huge, accepted.manifest as string, "ui://echo/main"));
    expect(e).toEqual({ type: "UiResourceTooLarge", detail: { len: huge.length } });
    expect(seen.resourceLengths).toEqual([]);
    // A resource within the limit does cross, so the watch would see it.
    checkUiResource(accepted.resource as string, accepted.manifest as string, "ui://echo/main");
    expect(seen.resourceLengths).toEqual([(accepted.resource as string).length]);
  });

  it("refuses inputs that can't reach Rust unchanged", () => {
    const accepted = parity.check_ui_resource[0] as Case;
    const m = accepted.manifest as string;
    expect(errorOf(checkUiResource(null as never, m, "ui://echo/main"))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkUiResource("\ud800", m, "ui://echo/main"))).toEqual({ type: "MalformedInput" });
    expect(errorOf(checkUiResource(accepted.resource as string, m, 5 as never))).toEqual({ type: "MalformedInput" });
    expect(errorOf(resolveView("not a list" as never, "echo:read", "ui://echo/main"))).toEqual({ type: "MalformedInput" });
    expect(errorOf(resolveView([m], "echo:read", "ui://echo/\ud800"))).toEqual({ type: "MalformedInput" });
    expect(errorOf(viewDigest(42 as never))).toEqual({ type: "MalformedInput" });
  });

  it("answers a read of a view the Scopes can't reach exactly as for a view that doesn't exist", () => {
    const found = (parity.resolve_view as Case[]).find((c) => (c.out as { ok: boolean }).ok)!;
    const ms = found.manifests as string[];
    const notYours = plain(resolveView(ms, "tonic:read", "ui://echo/main"));
    expect(notYours).toEqual({ ok: false, error: { type: "UnknownView" } });
    expect(plain(resolveView(ms, "tonic:read", "ui://echo/nothing"))).toEqual(notYours);
    expect(plain(resolveView(ms, "tonic:read", "ui://echo/Main"))).toEqual(notYours);
  });
});
