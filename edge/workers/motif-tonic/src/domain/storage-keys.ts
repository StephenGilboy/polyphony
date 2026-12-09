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
  return isProfileVersion(version) ? `profile/version/${version}` : null;
}
