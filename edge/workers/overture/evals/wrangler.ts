// What a live run asks of the repo's pinned Wrangler, on the Owner's own
// sign-in (OVT-0014 PR 4). Its text is never shown: `whoami` prints the
// Owner's email address, and an error can hold an account id.
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import type { Wrangler } from "./live.ts";

const BIN = join(import.meta.dirname, "..", "node_modules", ".bin", "wrangler");

export const pinnedWrangler: Wrangler = {
  // Started in the config's folder, which is the run's own, so no .env file or other config is read.
  whoami: (config, env) =>
    new Promise((resolve, reject) => {
      execFile(BIN, ["whoami", "--json", "--config", config], { cwd: dirname(config), env: { ...env }, timeout: 60_000 }, (error, stdout) => {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(error ?? new Error("whoami gave no JSON"));
        }
      });
    }),
  open: async (config) => (await import("wrangler")).getPlatformProxy<Record<string, unknown>>({ configPath: config, persist: false }),
};
