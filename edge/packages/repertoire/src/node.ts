// @polyphony/repertoire for Node (the `node` condition): the main thread or
// node:worker_threads. Only the deploy's scripts load it, to judge the
// Owner's Library config before it becomes a Worker secret, and the staging
// seed (REP-0007). A Node Web Worker isn't supported.
import "./load-node.ts";

export * from "./api.ts";
