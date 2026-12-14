// A new backup code from random bytes (FER-0008 PR 4, D-36). Pure: the
// shell draws the bytes. Ten bytes are 80 bits, written as 16 base32
// characters (RFC 4648's A-Z2-7, which has no 0, 1, 8 or 9), the alphabet
// Counterpoint reads. Counterpoint checks the result is a backup code and
// writes it as shown, so a shown code always normalises to itself.
import { displayBackupCode } from "@polyphony/counterpoint";
import { codeKind } from "../owner_grant/code.ts";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Bytes as base32 without padding: five bits a character. */
export function base32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits > 0 ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

/** A backup code in its normal form (to hash) and as shown, or null when Counterpoint doesn't read the bytes as one. */
export function backupCodeFrom(bytes: Uint8Array): { readonly normal: string; readonly shown: string } | null {
  const kind = codeKind(base32(bytes));
  if (kind.kind !== "Backup") return null;
  const shown = displayBackupCode(kind.code);
  return shown.ok && shown.value !== null ? Object.freeze({ normal: kind.code, shown: shown.value }) : null;
}
