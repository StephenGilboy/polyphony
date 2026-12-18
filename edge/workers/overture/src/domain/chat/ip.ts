// The network a chat request comes from, for the per-IP limit (OVT-0005).
// Pure. An IPv4 address counts as itself; an IPv6 address counts as its /64,
// so rotating addresses inside one allocation share one limit. The shell
// HMACs the result with the `ip` key before it is used as a limit key, so
// no address is stored or logged.

const V4 = /^(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}$/;
const HEXTET = /^[0-9a-f]{1,4}$/;

/** The eight hextets of an IPv6 address, or null. Embedded IPv4 tails are read as two hextets. */
function hextets(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const v4tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4tail !== null) {
    const v4 = v4tail[1] as string;
    if (!V4.test(v4)) return null;
    const [a, b, c, d] = v4.split(".").map(Number) as [number, number, number, number];
    s = `${s.slice(0, -v4.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const read = (h: string): number[] | null => {
    if (h === "") return [];
    const parts = h.split(":");
    if (!parts.every((p) => HEXTET.test(p))) return null;
    return parts.map((p) => parseInt(p, 16));
  };
  const head = read(halves[0] ?? "");
  const tail = halves.length === 2 ? read(halves[1] ?? "") : [];
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...Array.from({ length: fill }, () => 0), ...tail];
}

/** The network to count `ip` against: `4:<address>`, `6:<first four hextets>/64`, or null when it isn't an address. */
export function networkOf(ip: string): string | null {
  if (V4.test(ip)) return `4:${ip}`;
  const h = hextets(ip);
  if (h === null) return null;
  // An IPv4-mapped address (::ffff:a.b.c.d) is that IPv4 address.
  if (h.slice(0, 6).join(",") === "0,0,0,0,0,65535") return `4:${[(h[6] ?? 0) >> 8, (h[6] ?? 0) & 255, (h[7] ?? 0) >> 8, (h[7] ?? 0) & 255].join(".")}`;
  return `6:${h
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(":")}/64`;
}

/** The network for a request whose CF-Connecting-IP is `header`: requests without a readable one share a single network. */
export function requestNetwork(header: string | null): string {
  return (header === null ? null : networkOf(header.trim())) ?? "none";
}
