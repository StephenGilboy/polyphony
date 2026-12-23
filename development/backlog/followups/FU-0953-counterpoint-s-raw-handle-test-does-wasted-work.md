---
id: FU-953
picked_up_by: "Its own fix PR"
status: "done (fix PR): the walk goes by index, skips the calls nothing reads, and the test asserts once"
---

Counterpoint's `security.test.ts`, "reaches no raw WASM handle from anything the package returns", was reported to work the CPU for 15 to 23 s in a cloud container against its 20 s limit (raised once already, FU-454), failing full local gate runs. Most of that work checks nothing. `reachable()` in `test/helpers.ts` gathers about 44,000 values from `BoundMotifs`, nearly all of them refusals from its own methods, and takes them off its queue with `Array.shift()`, which moves the rest of the array each time. It also calls every function again after its last round and throws the results away. The test then runs one `expect` per value. Walk the queue by index, skip the calls after the last round, and assert once. The same values are then reached in the same order. Don't raise the limit.
