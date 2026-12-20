# elicit-stub (throwaway, CTR-0010 HUMAN check; never merged to main)

One-file MCP 2026-07-28 server with one Tool, `confirm_demo`, that asks for a
form through Multi Round-Trip Requests (`input_required` -> form -> retry with
`inputResponses` and `requestState`). No dependencies; Node 18+.

    node server.mjs              # http://localhost:3917/mcp
    claude mcp add --transport http elicit-stub http://localhost:3917/mcp

The terminal logs every request: the protocol era, the client name and version,
and the elicitation capability it declared. The Tool's answer starts with
`ELICIT-STUB RESULT: PASS|PARTIAL|NOT ACCEPTED|FAIL`.
