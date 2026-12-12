// Fermata's log lines go through @polyphony/logging (OPS-0004 PR 4): one
// closed list of outcomes, problems through console.error, and nothing a
// client sent ever reaching a field.
import { describe, expect, it, vi } from "vitest";
import { EVENTS, PROBLEMS, fermataLog, logFermata, logFermataCode, logFermataSettings, logOAuthError } from "../../src/shell/oauth/log.ts";

function linesOf(f: () => void): { out: unknown[]; err: unknown[] } {
  const out: unknown[] = [];
  const err: unknown[] = [];
  const o = vi.spyOn(console, "log").mockImplementation((s: unknown) => void out.push(JSON.parse(String(s))));
  const e = vi.spyOn(console, "error").mockImplementation((s: unknown) => void err.push(JSON.parse(String(s))));
  try {
    f();
  } finally {
    o.mockRestore();
    e.mockRestore();
  }
  return { out, err };
}

describe("given Fermata's logger", () => {
  const log = fermataLog("staging");

  it("then an outcome it can't serve past goes through console.error, and any other through console.log, each one line naming the Worker and environment", () => {
    for (const p of PROBLEMS) expect(linesOf(() => logFermata(log, p))).toEqual({ out: [], err: [{ request_id: null, worker: "fermata", environment: "staging", outcome: p }] });
    for (const ev of EVENTS) expect(linesOf(() => logFermata(log, ev))).toEqual({ out: [{ request_id: null, worker: "fermata", environment: "staging", outcome: ev }], err: [] });
  });

  it("then settings are named in the reason, and an environment it doesn't know is written as invalid", () => {
    const { err } = linesOf(() => logFermataSettings(fermataLog("prod-ish"), "startup_refused", ["SUBJECT_PEPPER", "OWNER_EMAIL"]));
    expect(err).toEqual([{ request_id: null, worker: "fermata", environment: "invalid", outcome: "startup_refused", reason: "SUBJECT_PEPPER:OWNER_EMAIL" }]);
  });
});

describe("security: given values a client or a service chose", () => {
  const log = fermataLog("production");
  const address = ["visitor", "@", "example.test"].join("");

  it("then an error code that isn't Email Service's shape logs as other, never the value", () => {
    const { err } = linesOf(() => {
      logFermataCode(log, "sign_in_mail_failed", "E_DELIVERY_FAILED");
      logFermataCode(log, "sign_in_mail_failed", `failed for ${address}`);
      logFermataCode(log, "sign_in_mail_failed", undefined);
    });
    expect(err.map((l) => (l as { reason: string }).reason)).toEqual(["E_DELIVERY_FAILED", "other", "other"]);
  });

  it("then a library error whose fields hold anything but code words is written as invalid, and its status only when it is one", () => {
    const { out } = linesOf(() => {
      logOAuthError(log, { code: "invalid_grant", status: 400, internal: { category: "token", reason: "code_mismatch" } });
      logOAuthError(log, { code: "invalid_grant", status: 99, internal: { category: "token", reason: `no grant for ${address}` } });
    });
    expect(out).toEqual([
      { request_id: null, worker: "fermata", environment: "production", outcome: "oauth_error", reason: "token:code_mismatch:invalid_grant", status: 400 },
      { request_id: null, worker: "fermata", environment: "production", outcome: "oauth_error", reason: "invalid", status: "invalid" },
    ]);
    expect(JSON.stringify(out)).not.toContain(address);
  });

  it("then a library error with a server status (5xx) goes through console.error, so Workers Issues groups it, and a client one doesn't", () => {
    const { out, err } = linesOf(() => {
      logOAuthError(log, { code: "temporarily_unavailable", status: 503, internal: { category: "storage", reason: "unavailable" } });
      logOAuthError(log, { code: "invalid_request", status: 400, internal: { category: "authorize", reason: "bad_request" } });
    });
    expect(err).toEqual([{ request_id: null, worker: "fermata", environment: "production", outcome: "oauth_error", reason: "storage:unavailable:temporarily_unavailable", status: 503 }]);
    expect(out).toEqual([{ request_id: null, worker: "fermata", environment: "production", outcome: "oauth_error", reason: "authorize:bad_request:invalid_request", status: 400 }]);
  });

  it("then a setting name that isn't a constant's shape makes the reason invalid, never the name", () => {
    const { err } = linesOf(() => logFermataSettings(log, "pages_unconfigured", ["SITE_NAME", address]));
    expect(err).toEqual([{ request_id: null, worker: "fermata", environment: "production", outcome: "pages_unconfigured", reason: "invalid" }]);
  });
});
