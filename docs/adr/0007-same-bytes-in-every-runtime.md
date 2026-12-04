---
status: accepted
---

# The flight model gives the same bytes in every runtime

The flight model runs in Node, where the tests and the site's build run, and in Convex's runtime, where the publisher runs. ECMAScript fixes the result of `+`, `-`, `*`, `/` and `Math.sqrt` but leaves `Math.sin`, `Math.cos`, `**` and the other elementary functions to each engine, and those once differed by a bit between Node and Convex, enough to change a published trajectory file. So the flight model uses its own elementary functions, a line-by-line port of FDLIBM 5.3 built only from exactly specified operations, and a lint rule refuses every engine-defined `Math` function, `Math.random` and `**` in its source. The same inputs give the same published bytes in every runtime.

## Considered Options

- **Accept one-bit differences between engines.** Rejected: tests in Node could never confirm the exact files Convex publishes, and a runtime update could change the bytes with no new data, giving trajectories new revisions and marking them upgraded for viewers.

## Consequences

- The published-bytes digests are pinned in Node (`packages/site/published-bytes.test.ts`) and in Convex's runtime (the Convex package's real-backend test). Both rest on this decision, which is why it is hard to reverse.
- The port is held to FDLIBM's own results bit for bit, and its license notices travel with it into every browser chunk that holds it.
- Only what is published must be exact; the site's display code may use the engine's `Math`.

The rules are in the flight-model library's [README](../../packages/flight-model/README.md), "Same bytes in every runtime".
