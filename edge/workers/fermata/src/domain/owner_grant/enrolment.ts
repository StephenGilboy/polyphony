// What the Owner's authenticator app is given when re-enrolling (FER-0012,
// D-374): the secret as base32 text (RFC 4648, no padding), grouped for
// reading, and the otpauth URI the QR code carries (SHA-1, 6 digits, 30
// seconds: what codeAt checks). Pure. Only the enrol page's body ever
// holds these.
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The bytes as base32 text without padding. */
export function base32(bytes: Uint8Array): string {
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  return bits > 0 ? out + BASE32[(acc << (5 - bits)) & 31] : out;
}

/** Base32 text in groups of four, for typing it in by hand. */
export function grouped(text: string): string {
  return text.match(/.{1,4}/g)?.join(" ") ?? "";
}

/** The Key URI an authenticator app reads: the site's name as issuer, "Owner" as the account. */
export function otpauthUri(siteName: string, secret: string): string {
  const issuer = encodeURIComponent(siteName);
  return `otpauth://totp/${issuer}:Owner?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}
