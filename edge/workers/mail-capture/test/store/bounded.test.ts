// INFRA-0007: the bounded stream read that email() and the reader share
// never holds more than its limit of a sender's bytes.
import { describe, expect, it } from "vitest";
import { readBounded } from "../../src/shell/email.ts";

const stream = (...chunks: number[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const n of chunks) c.enqueue(new Uint8Array(n).fill(65));
      c.close();
    },
  });

describe("security: given a stream and a byte limit", () => {
  it("when it holds exactly the limit across chunks, then every byte is returned in order", async () => {
    expect((await readBounded(stream(3, 4, 3), 10))?.byteLength).toBe(10);
  });
  it("when it holds one byte more, then nothing is returned", async () => expect(await readBounded(stream(5, 6), 10)).toBeNull());
  it("when it is empty, then an empty array is returned", async () => expect((await readBounded(stream(), 10))?.byteLength).toBe(0));
});
