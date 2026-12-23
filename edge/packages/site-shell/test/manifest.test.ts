// The manifest's shape only (D-261): the known names, each a sha384 SRI
// hash. Whether the hashes are fresh is Overture's test, since it owns the
// files; this package never reads another package's folder.
import { describe, expect, it } from "vitest";
import { ASSET_MANIFEST, ASSET_NAMES } from "../src/index.ts";

describe("given the asset manifest", () => {
  it("then it names the page shell's stable path and exactly the known assets", () => {
    expect(ASSET_MANIFEST.path).toBe("/connect/assets/");
    expect(ASSET_NAMES).toEqual(["tokens.css", "overture.css", "accent.js", "page.js", "chat.js", "favicon.svg"]);
    expect(Object.keys(ASSET_MANIFEST.files).sort()).toEqual([...ASSET_NAMES].sort());
    expect(Object.keys(ASSET_MANIFEST).sort()).toEqual(["files", "path"]);
  });

  it("then each entry is sha384- and 64 base64 characters (48 bytes)", () => {
    for (const name of ASSET_NAMES) expect(ASSET_MANIFEST.files[name], name).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
  });
});
