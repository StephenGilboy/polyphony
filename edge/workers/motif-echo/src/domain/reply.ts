// Echo's replies (MOT-0001): the greeting, the echo, and the two easter
// eggs. Pure: no I/O, no clock, no platform.

export const HELLO = "Hello, World!";

export const POLO = "Polo";

/**
 * The fixed loopback line ping gets. A constant, never measured: no real
 * address, host name, region or time (security 6).
 */
export const PING_REPLY = "64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms";

/**
 * "Marco" gets "Polo" and "ping" gets the loopback line, ignoring case and
 * surrounding white space; any other text comes back exactly as given.
 */
export function reply(text: string): string {
  const said = text.trim().toLowerCase();
  if (said === "marco") return POLO;
  if (said === "ping") return PING_REPLY;
  return text;
}
