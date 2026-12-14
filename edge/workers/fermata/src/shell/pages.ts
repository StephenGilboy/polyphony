// The pages every Fermata route renders from: the page config, the shared
// shell and the HMAC key links and sessions are hashed under. Its own module
// so the Lockdown gate and link.ts don't import each other (FER-0009 PR 5b).
import { ASSET_MANIFEST } from "@polyphony/site-shell";
import { type Shell, assetsFrom } from "../domain/pages/pages.ts";
import { type PageConfig, readPageConfig } from "../domain/pages/site.ts";
import { fermataLogFor, logFermataSettings } from "./oauth/log.ts";

/** What the link and sign-in pages need: their config, the page shell and the HMAC key links are hashed under. */
export type Pages = { readonly config: PageConfig; readonly shell: Shell; readonly key: CryptoKey };

const made = new WeakMap<object, Promise<Pages | null>>();

function bytesOf(base64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

/** The pages for this env object, made once; null (and one line naming the settings) when config is missing. */
export function pagesFor(env: Readonly<Record<string, unknown>>): Promise<Pages | null> {
  let p = made.get(env);
  if (p === undefined) {
    p = (async (): Promise<Pages | null> => {
      const read = readPageConfig(env);
      if (!read.ok) {
        logFermataSettings(fermataLogFor(env), "pages_unconfigured", read.problems);
        return null;
      }
      const key = await crypto.subtle.importKey("raw", bytesOf(read.value.linkKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return Object.freeze({ config: read.value, shell: Object.freeze({ siteName: read.value.siteName, assets: assetsFrom(ASSET_MANIFEST) }), key });
    })().catch((): null => null);
    made.set(env, p);
  }
  return p;
}

/** A token's or a cookie's keyed hash: HMAC-SHA-256 under SIGN_IN_LINK_KEY, as 64 lower-case hex characters. */
export async function keyedHash(key: CryptoKey, value: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

