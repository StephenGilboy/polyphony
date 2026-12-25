// The names a reader sees, and how its client writes them.

/** The server's name, which a reader sees in front of every Tool's. Claude Code keeps "workspace" for itself and leaves out a server that has it. */
export const SERVER_NAME = "library";
export const SHELF_TOOL = "repertoire.shelf";
export const CHECK_TOOL = "workbench.set_check";
/** The Tool that carries a closed answer in Claude Code's stream. */
export const ANSWER_TOOL = "StructuredOutput";

/** What Claude Code puts before the name of each of this server's Tools. */
export const PREFIX = `mcp__${SERVER_NAME}__`;
/** A Tool's name as Claude Code writes it in its stream. */
export const streamName = (tool: string): string => PREFIX + tool.replaceAll(/[^A-Za-z0-9_-]/g, "_");
