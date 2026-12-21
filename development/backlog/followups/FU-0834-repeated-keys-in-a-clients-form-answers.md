---
id: FU-834
picked_up_by: "A CTR story"
status: "open"
---

A client's `inputResponses`, and the `content` of one response, are read last-wins when a JSON key repeats (`read_retry` parses through serde_json's map), while every other Counterpoint reader refuses a repeated key (`panels::unique::unique_map`). Read both through the unique-key reader and refuse a repeat as `InvalidRetry`. Found by CTR-0010 PR 2's code review (non-blocking); filed by REP-0005 PR 3, the first Motif to read retries.
