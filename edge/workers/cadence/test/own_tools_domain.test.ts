// CAD-0008 PR 2: Cadence's own Tool manifest and the text of its status
// answer. Pure: no Motif, registry or env.
import { CONTRACT_VERSION, type MotifStatus, parseManifest, parseOwnTools } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { MOTIFS_TOOL, ownManifest } from "../src/domain/own_tools/manifest.ts";
import { statusAnswer } from "../src/domain/own_tools/status.ts";

const AT = Date.UTC(2026, 11, 22, 10) / 1000;
const DIGEST = "a".repeat(64);
const online: MotifStatus = { motif: "tonic", state: "Online", last_change_at: AT };

describe("Cadence's own Tool manifest (D-61)", () => {
  it("passes the same Counterpoint checks as any Motif's, for the reserved Motif cadence only", () => {
    const text = JSON.stringify(ownManifest(CONTRACT_VERSION));
    expect(parseManifest(text).ok).toBe(true);
    expect(parseOwnTools(text)).toMatchObject({ ok: true, value: { manifest: { motif: "cadence" } } });
  });

  it("holds cadence.motifs and nothing else: no Disable Tool and no Enable Tool", () => {
    const { tools } = ownManifest(CONTRACT_VERSION);
    expect(tools.map((t) => [t.name, t.required_scope])).toEqual([[MOTIFS_TOOL, "cadence:read"]]);
    expect(MOTIFS_TOOL).toBe("cadence.motifs");
    expect(tools[0]?.input_schema).toEqual({ type: "object", properties: {}, additionalProperties: false });
  });
});

describe("the status answer", () => {
  it("given Motifs without detail, then it gives id, state and last change in ISO 8601 UTC, and no detail key", () => {
    const offline: MotifStatus = { motif: "echo", state: "Disabled", last_change_at: AT + 61, detail: null };
    expect(JSON.parse(statusAnswer([offline, online], "cadence:read"))).toEqual({
      motifs: [
        { motif: "echo", state: "Disabled", last_change_at: "2026-12-22T10:01:01Z" },
        { motif: "tonic", state: "Online", last_change_at: "2026-12-22T10:00:00Z" },
      ],
    });
  });

  it("given Counterpoint's detail, then it passes reason, digest and history on, every time in ISO 8601 UTC", () => {
    const history = [{ at: AT, from: "Online" as const, to: "Disabled" as const, reason: "OwnerDisabled" as const, manifest_changed: false, via: "CommandLine" as const }];
    const m: MotifStatus = { ...online, state: "Disabled", detail: { reason: "OwnerDisabled", digest: DIGEST, history } };
    expect(JSON.parse(statusAnswer([m], "cadence:read cadence:read_private"))).toEqual({
      motifs: [
        {
          motif: "tonic",
          state: "Disabled",
          last_change_at: "2026-12-22T10:00:00Z",
          detail: { reason: "OwnerDisabled", digest: DIGEST, history: [{ ...history[0], at: "2026-12-22T10:00:00Z" }] },
        },
      ],
    });
  });

  it("given no Motif, then the one fixed note for a caller without cadence:read_private, and the Owner's for one with it", () => {
    const visitor = { motifs: [], note: "None of the Motifs this connection can use has reported yet." };
    for (const scopes of ["cadence:read", "cadence:read cadence:read_privately", "cadence:read xcadence:read_private"]) expect(JSON.parse(statusAnswer([], scopes)), scopes).toEqual(visitor);
    expect(JSON.parse(statusAnswer([], "cadence:read cadence:read_private"))).toEqual({ motifs: [], note: "No Motif has reported yet. Each one appears after its first probe." });
  });
});
