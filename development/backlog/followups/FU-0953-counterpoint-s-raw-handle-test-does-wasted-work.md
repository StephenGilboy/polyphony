---
id: FU-953
picked_up_by: "Its own fix PR"
status: "done (fix PR): the walk goes by index, and the test asserts once"
---

Counterpoint's `security.test.ts`, "reaches no raw WASM handle from anything the package returns", was reported to work the CPU for 15 to 23 s in a cloud container against its 20 s limit (raised once already, FU-454), failing full local gate runs. `reachable()` in `test/helpers.ts` gathers about 44,000 values from `BoundMotifs`, nearly all of them refusals from its own methods, and took them off its queue with `Array.shift()`, which moves the rest of the array each time. The test then ran one `expect` per value. Walk the queue by index and assert once: the same values are reached in the same order. Keep the last round's calls, whose side effects the test can see. Don't raise the limit.
