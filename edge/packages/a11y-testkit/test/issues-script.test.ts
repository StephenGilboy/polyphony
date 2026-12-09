// ACC-0003 (acceptance 4, plan Approach 9 and 10): scripts/issues.mjs, the
// nightly report job's one run: line, against a stubbed fetch. It reads the
// open issues, plans with planIssues and writes through the REST API; an API
// error fails it.
import { describe, expect, it } from "vitest";
import { main } from "../scripts/issues.mjs";
import { BOT, marker, titleFor } from "../src/issues.ts";
import { outputsOf } from "../src/results.ts";

const KEY = "clean.chat.0.chat";

interface Call {
  method: string;
  url: string;
  body: unknown;
  auth: string | null;
}

function stub(open: object[], fail: (c: Call) => boolean = () => false) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const c = { method: init.method ?? "GET", url, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.["authorization"] ?? null };
    calls.push(c);
    if (fail(c)) return new Response("nope", { status: 500 });
    if (c.method === "GET") return new Response(JSON.stringify(url.includes("page=1") ? open : []), { status: 200 });
    return new Response(JSON.stringify({ number: 99 }), { status: 201 });
  };
  return { calls, fetch };
}

const env = (vo: Record<string, string>, nvda: Record<string, string> = { RESULT: "success", ...outputsOf({ complete: true, reader: "nvda", passed: [], failed: [], outside: [] }) }) => ({
  GITHUB_TOKEN: "test-token",
  GITHUB_REPOSITORY: "owner/repo",
  GITHUB_API_URL: "https://api.github.test",
  RUN_URL: "https://github.test/owner/repo/actions/runs/5",
  VOICEOVER_RESULT: vo["RESULT"] ?? "",
  VOICEOVER_PASSED: vo["passed"] ?? "",
  VOICEOVER_FAILED: vo["failed"] ?? "",
  VOICEOVER_OUTSIDE: vo["outside"] ?? "",
  VOICEOVER_ARTIFACT_URL: "https://github.test/a/vo",
  NVDA_RESULT: nvda["RESULT"] ?? "",
  NVDA_PASSED: nvda["passed"] ?? "",
  NVDA_FAILED: nvda["failed"] ?? "",
  NVDA_OUTSIDE: nvda["outside"] ?? "",
  NVDA_ARTIFACT_URL: "https://github.test/a/nvda",
});

describe("issues.mjs", () => {
  it("given a failing scenario and no open issue, then it lists open issues, then opens one, with the token in the header only", async () => {
    const { calls, fetch } = stub([]);
    const code = await main(env({ RESULT: "failure", ...outputsOf({ complete: true, reader: "voiceover", passed: [], failed: [{ key: KEY, reader: "voiceover", cause: "sr:announce-count" }], outside: [] }) }), fetch, () => undefined);
    expect(code).toBe(0);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toMatch(/^https:\/\/api\.github\.test\/repos\/owner\/repo\/issues\?state=open/);
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("https://api.github.test/repos/owner/repo/issues");
    expect(post).toBeDefined();
    expect((post?.body as { title: string } | undefined)?.title).toBe(titleFor(KEY, "voiceover"));
    for (const c of calls) {
      expect(c.auth).toBe("Bearer test-token");
      expect(c.url).not.toContain("test-token");
    }
  });

  it("given a green run and our open issue, then it comments and closes it", async () => {
    const open = [{ number: 12, title: titleFor(KEY, "voiceover"), body: marker(KEY, "voiceover"), user: { login: BOT } }];
    const { calls, fetch } = stub(open);
    await main(env({ RESULT: "success", ...outputsOf({ complete: true, reader: "voiceover", passed: [KEY], failed: [], outside: [] }) }), fetch, () => undefined);
    expect(calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url.replace("https://api.github.test/repos/owner/repo", "")}`)).toEqual(["POST /issues/12/comments", "PATCH /issues/12"]);
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ state: "closed", state_reason: "completed" });
  });

  it("security: given open pull requests in the issues list, then they are never treated as issues", async () => {
    const open = [{ number: 13, title: titleFor(KEY, "voiceover"), body: marker(KEY, "voiceover"), user: { login: BOT }, pull_request: {} }];
    const { calls, fetch } = stub(open);
    await main(env({ RESULT: "success", ...outputsOf({ complete: true, reader: "voiceover", passed: [KEY], failed: [], outside: [] }) }), fetch, () => undefined);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("given an API error, then it fails", async () => {
    const { fetch } = stub([], (c) => c.method === "POST");
    const code = await main(env({ RESULT: "failure" }), fetch, () => undefined);
    expect(code).not.toBe(0);
  });

  it("given no token or repository, then it fails before any request", async () => {
    const { calls, fetch } = stub([]);
    expect(await main({ ...env({ RESULT: "success" }), GITHUB_TOKEN: "" }, fetch, () => undefined)).not.toBe(0);
    expect(calls).toEqual([]);
  });
});
