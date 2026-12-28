// @polyphony/site-shell (D-261): the page shell Overture's and Fermata's
// pages share, as data. The asset manifest gives each stylesheet, script
// and icon Overture serves at /connect/assets/ its SRI hash; Overture's
// `pnpm run manifest` writes it, and Overture's test fails when it is stale.
// No code from either Worker lives here.
import manifest from "../asset-manifest.json" with { type: "json" };

export const ASSET_NAMES = ["tokens.css", "overture.css", "accent.js", "page.js", "chat.js", "favicon.svg", "preview.png"] as const;
export type AssetName = (typeof ASSET_NAMES)[number];

/**
 * The classes inside `main` both Workers may rely on (the README's markup
 * contract). Overture's test fails if its stylesheet stops defining one.
 */
export const SHELL_CLASSES = ["panel", "prompt", "button", "status", "field", "error-summary", "missing"] as const;

export interface AssetManifest {
  /** Where the assets are served, on the same origin as the pages. */
  readonly path: "/connect/assets/";
  /** Each asset's Subresource Integrity value, sha384. */
  readonly files: Readonly<Record<AssetName, string>>;
}

export const ASSET_MANIFEST: AssetManifest = manifest as AssetManifest;
