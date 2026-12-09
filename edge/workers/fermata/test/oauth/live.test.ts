// FER-0004: Fermata's live scenarios (development/live/fermata/scenarios.mjs)
// run here against the real Worker with the production sign-in seam, so the
// checks staging will run after FU-470 are known to pass against this code.
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs module outside this package, without types.
import { scenarios } from "../../../../../development/live/fermata/scenarios.mjs";
import { signIn } from "../../src/shell/oauth/sign_in/index.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { fermataFor } from "./harness.ts";

freshStorePerTest();

type Scenario = { id: string; run(ctx: unknown): Promise<{ ok: boolean; detail: string }> };

describe("given Fermata as staging deploys it (the production sign-in seam), when the live scenarios run against it", () => {
  for (const s of scenarios as Scenario[]) {
    it(`then ${s.id} passes`, async () => {
      const f = fermataFor({ signIn });
      const host = new URL(f.origin).host;
      const r = await s.run({ environment: "staging", host, fetch: (u: string, init?: RequestInit) => f.send(new Request(u, { ...init, redirect: "manual" })) });
      expect(r, s.id).toMatchObject({ ok: true });
    });
  }
});
