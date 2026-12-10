// Writes the page shell's asset manifest (D-261): the SRI hash (sha384) of
// each file Overture serves at /connect/assets/. It writes into another
// package on purpose: @polyphony/site-shell holds the manifest so Fermata can
// read it without reading Overture's folder. test/node/manifest.test.ts fails
// when the committed manifest is stale; run `pnpm run manifest` after
// changing an asset.
//   node scripts/manifest.ts          write it
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ASSET_NAMES, ASSETS_PREFIX } from "../src/domain/routes.ts";

export const ASSETS_PATH = ASSETS_PREFIX;

export interface Manifest {
  readonly path: string;
  readonly files: Readonly<Record<string, string>>;
}

/** The manifest for the files in `dir`, in ASSET_NAMES order. */
export function manifestFor(dir: string): Manifest {
  const files: Record<string, string> = {};
  for (const name of ASSET_NAMES) files[name] = `sha384-${createHash("sha384").update(readFileSync(join(dir, name))).digest("base64")}`;
  return { path: ASSETS_PATH, files };
}

const here = fileURLToPath(new URL(".", import.meta.url));
export const MANIFEST_FILE = join(here, "..", "..", "..", "packages", "site-shell", "asset-manifest.json");

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const manifest = manifestFor(join(here, "..", "public", "connect", "assets"));
  writeFileSync(MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${MANIFEST_FILE}`);
}
