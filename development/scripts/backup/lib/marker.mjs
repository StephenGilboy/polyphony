// Where a component's restore marker lives (OPS-0005): a table in D1, a key in
// KV. What it means is in restore.mjs. Nothing here needs an installed
// package, since the deploy's own code loads it (deploy/lib/workers.mjs).
export const MARKER_TABLE = "restore_marker";
export const MARKER_KEY = "restore-marker";

export const MARKER_SQL = `SELECT marker FROM ${MARKER_TABLE}`;
// One statement: a table without its row would be a marker that says nothing.
const WRITE_SQL = `CREATE TABLE ${MARKER_TABLE} AS SELECT ? AS marker`;
const UPDATE_SQL = `UPDATE ${MARKER_TABLE} SET marker = ?`;
const REMOVE_SQL = `DROP TABLE ${MARKER_TABLE}`;

/** Writes, changes and removes a component's marker, in its first declared store: `at` is { kind, resource }. */
export const markers = (api) => ({
  write: ({ kind, resource }, marker) => (kind === "d1" ? api.d1Batch(resource, [[WRITE_SQL, [JSON.stringify(marker)]]]) : api.kvPut(resource, MARKER_KEY, JSON.stringify(marker))),
  update: ({ kind, resource }, marker) => (kind === "d1" ? api.d1Batch(resource, [[UPDATE_SQL, [JSON.stringify(marker)]]]) : api.kvPut(resource, MARKER_KEY, JSON.stringify(marker))),
  remove: ({ kind, resource }) => (kind === "d1" ? api.d1Batch(resource, [[REMOVE_SQL, []]]) : api.kvDelete(resource, MARKER_KEY)),
});
