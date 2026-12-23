// Backblaze B2 as the Worker sees it, from its API pages (read 2026-12-23):
// authorize, get an upload URL, upload, hide. It refuses everything else, as
// a key that can only write does.
import { vi } from "vitest";
import { OUTSIDE_KEY } from "./outside-key.ts";

const API = "https://api005.backblazeb2.com";
const POD = "https://pod-050-1000-00.backblaze.com/upload";
type Step = "authorize" | "url" | "upload" | "hide";

export interface Backblaze {
  readonly files: Map<string, Uint8Array>;
  readonly hidden: Set<string>;
  /** Every step asked for, with the file it named. */
  readonly calls: string[];
  /** Answers `step` with this instead, for files whose name includes `file`, this many times. */
  fail(step: Step, answer: { status: number; code: string } | "no answer", times?: number, file?: string): void;
}

/** Puts a Backblaze in place of the network. */
export function backblaze(): Backblaze {
  const files = new Map<string, Uint8Array>();
  const hidden = new Set<string>();
  const calls: string[] = [];
  const failures: { step: Step; answer: { status: number; code: string } | "no answer"; left: number; file: string }[] = [];
  const no = (status: number, code: string) => Response.json({ status, code, message: "a message that is never repeated" }, { status });
  const step = (name: Step, file: string, answer: () => Response): Response => {
    calls.push(file === "" ? name : `${name} ${file}`);
    const f = failures.find((x) => x.step === name && x.left > 0 && file.includes(x.file));
    if (f === undefined) return answer();
    f.left--;
    if (f.answer === "no answer") throw new TypeError("network connection lost");
    return no(f.answer.status, f.answer.code);
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const auth = headers.get("authorization");
    if (url === "https://api.backblazeb2.com/b2api/v4/b2_authorize_account") {
      return step("authorize", "", () =>
        auth === `Basic ${btoa(OUTSIDE_KEY)}`
          ? Response.json({ accountId: "1234567890ab", authorizationToken: "account-token", apiInfo: { storageApi: { apiUrl: API, allowed: { buckets: [{ id: "bucket-1", name: null }], capabilities: ["writeFiles"], namePrefix: "sets/" } } } })
          : no(401, "unauthorized"),
      );
    }
    if (url === `${API}/b2api/v4/b2_get_upload_url?bucketId=bucket-1` && auth === "account-token") {
      return step("url", "", () => Response.json({ bucketId: "bucket-1", uploadUrl: POD, authorizationToken: `upload-token-${calls.filter((c) => c === "url").length}` }));
    }
    if (url === POD && init?.method === "POST" && auth === `upload-token-${calls.filter((c) => c === "url").length}`) {
      const name = decodeURIComponent(headers.get("x-bz-file-name") ?? "");
      const bytes = new Uint8Array(init.body as Uint8Array);
      const sha1 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
      return step("upload", name, () => {
        if (headers.get("x-bz-content-sha1") !== sha1 || headers.get("content-type") === null || !name.startsWith("sets/")) return no(400, "bad_request");
        files.set(name, bytes);
        return Response.json({ fileName: name });
      });
    }
    if (url === `${API}/b2api/v4/b2_hide_file` && init?.method === "POST" && auth === "account-token") {
      const { bucketId, fileName } = JSON.parse(String(init.body)) as { bucketId: string; fileName: string };
      return step("hide", fileName, () => {
        if (bucketId !== "bucket-1") return no(400, "bad_bucket_id");
        if (hidden.has(fileName)) return no(400, "already_hidden");
        if (!files.has(fileName)) return no(400, "no_such_file");
        hidden.add(fileName);
        return Response.json({ action: "hide", fileName });
      });
    }
    return no(401, "unauthorized");
  });
  return { files, hidden, calls, fail: (s, answer, times = Infinity, file = "") => void failures.push({ step: s, answer, left: times, file }) };
}
