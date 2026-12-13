// The KV key layout for Tonic (TON-0001), defined once: TON-0002 reads it and
// TON-0003 writes it. What is stored under each key (the canonical bytes, the
// signature, the signed pointer) is theirs.
import { isProfileVersion } from "./profile.ts";

/** The key of the pointer to the current Profile version. */
export function currentKey(): string {
  return "profile/current";
}

/** The key of one Profile version's document, or null for a malformed ProfileVersion. */
export function versionKey(version: string): string | null {
  return isProfileVersion(version) ? `${VERSION_PREFIX}${version}` : null;
}

/** The prefix of every stored version's key. */
export const VERSION_PREFIX = "profile/version/";

/** The key of the Owner's one unpublished draft (TON-0007): its canonical bytes. */
export function draftKey(): string {
  return "profile/draft";
}

/** The key of the pointer history (D-232): unsigned, read for times only. */
export function historyKey(): string {
  return "profile/history";
}
