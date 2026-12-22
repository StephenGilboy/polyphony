// What a Motif's own code may run, and what counts as an additive table change.
export const isDataStatement = (sql) =>
  typeof sql === "string" && /^\s*(select|insert|update|delete|with)\b/i.test(sql) && !/;\s*\S/.test(sql);

const NAME = '"?[a-z][a-z0-9_]*"?';
const additive = [
  new RegExp(`^create table (if not exists )?${NAME} ?\\([^;]*\\)( strict)?;?$`, "i"),
  new RegExp(`^create index (if not exists )?${NAME} on ${NAME} ?\\([^;]*\\);?$`, "i"),
  new RegExp(`^alter table ${NAME} add column [^;]*;?$`, "i"),
];
export const additiveOnly = (sql) => additive.some((r) => r.test(sql.trim().replace(/\s+/g, " ")));
