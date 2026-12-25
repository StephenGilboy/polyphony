// Which Workers may use each queue (FU-912): the producers and consumers
// that edge/workers/*/wrangler.jsonc declares, by queue name. OpenTofu makes
// the queue, but a Worker's deploy binds it, so only these files say who
// belongs there. A config that can't be read throws: the caller then has
// nothing to excuse a queue with.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonc } from "../../environments/lib/jsonc.mjs";

/** { <queue name>: { producers: [<Worker name>], consumers: [<Worker name>] } }, over every environment. */
export function declaredQueueUse(repo) {
  const use = Object.create(null);
  const dir = join(repo, "edge/workers");
  const workers = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
  for (const w of workers) {
    let text;
    try { text = readFileSync(join(dir, w.name, "wrangler.jsonc"), "utf8"); } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    const read = readJsonc(text);
    if (!read.ok) throw new Error(`edge/workers/${w.name}/wrangler.jsonc doesn't read: ${read.error} (line ${read.line})`);
    const config = read.value;
    for (const level of [config, ...Object.values(config.env ?? {})]) {
      for (const kind of ["producers", "consumers"]) {
        for (const { queue } of level.queues?.[kind] ?? []) {
          use[queue] ??= { producers: [], consumers: [] };
          use[queue][kind].push(level.name);
        }
      }
    }
  }
  return use;
}
