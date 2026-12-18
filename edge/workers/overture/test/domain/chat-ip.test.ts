// OVT-0005 security 6: rotating IPv6 addresses within one /64 count as one
// network for the per-IP limit; IPv4 counts as itself.
import { describe, expect, it } from "vitest";
import { networkOf, requestNetwork } from "../../src/domain/chat/ip.ts";

const hex = (n: number) => n.toString(16);
const rand16 = () => Math.floor(Math.random() * 0x10000);

describe("given a client address", () => {
  it("then IPv4 is itself", () => {
    expect(networkOf("192.0.2.1")).toBe("4:192.0.2.1");
    expect(networkOf("192.0.2.2")).toBe("4:192.0.2.2");
  });

  it("then any two IPv6 addresses in one /64 are one network, however written", () => {
    const n = networkOf("2001:db8:1:2::1");
    expect(n).toBe("6:2001:db8:1:2/64");
    for (const ip of ["2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:0DB8:0001:0002:0:0:0:9", "2001:db8:1:2:a:b:192.0.2.1"]) expect(networkOf(ip)).toBe(n);
  });

  it("then (property) 500 random interface ids in one /64 all count as that /64, and another /64 doesn't", () => {
    for (let i = 0; i < 500; i++) {
      const tail = [rand16(), rand16(), rand16(), rand16()].map(hex).join(":");
      expect(networkOf(`2001:db8:abcd:12:${tail}`)).toBe("6:2001:db8:abcd:12/64");
    }
    expect(networkOf("2001:db8:abcd:13::1")).not.toBe("6:2001:db8:abcd:12/64");
  });

  it("then an IPv4-mapped IPv6 address is that IPv4 address", () => {
    expect(networkOf("::ffff:192.0.2.1")).toBe("4:192.0.2.1");
    expect(networkOf("::ffff:c000:201")).toBe("4:192.0.2.1");
  });

  it.each(["", "abc", "256.0.0.1", "1.2.3", "01.2.3.4", "1:2:3:4:5:6:7:8:9", "1::2::3", "12345::", "::ffff:300.0.0.1", "1.2.3.4 "])("then %j isn't an address", (ip) => {
    expect(networkOf(ip)).toBeNull();
  });

  it("then requests without a readable address share one network", () => {
    expect(requestNetwork(null)).toBe("none");
    expect(requestNetwork("garbage")).toBe("none");
    expect(requestNetwork(" 192.0.2.1 ")).toBe("4:192.0.2.1");
  });
});
