// OVT-0005: the chat is wired only at the local level until OVT-0007, so on
// staging (this project) its route reaches Overture and answers
// unavailable, and the pages are unaffected.
import { describe, expect, it } from "vitest";
import { refusal } from "../src/domain/chat/answers.ts";
import { handle } from "../src/shell/handler.ts";
import { envWith, get } from "./helpers.ts";

describe("given staging, where the chat isn't wired yet", () => {
  it("then POST /chat/session answers unavailable with no-store, and nothing reaches siteverify", async () => {
    let called = false;
    const deps = { verify: async () => ((called = true), true), now: () => 0 };
    const request = new Request("https://staging.example.com/chat/session", { method: "POST", headers: { origin: "https://staging.example.com", "content-type": "application/json" }, body: '{"turnstile":"t"}' });
    const r = await handle(request, envWith() as never, deps);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual(refusal("unavailable").body);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(called).toBe(false);
  });

  it("then the pages still answer", async () => {
    expect((await get("/")).status).toBe(200);
  });
});
