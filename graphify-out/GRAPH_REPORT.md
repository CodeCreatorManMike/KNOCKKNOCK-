# Graph Report - KNOCK KNOCK  (2026-12-02)

## Corpus Check
- 7 files · ~1,322,785 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 33 nodes · 39 edges · 5 communities (4 shown, 1 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `5bf87f29`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]

## God Nodes (most connected - your core abstractions)
1. `__facade_register__()` - 5 edges
2. `fetch()` - 4 edges
3. `Handler` - 4 edges
4. `__Facade_ScheduledController__` - 3 edges
5. `wrapExportedHandler()` - 3 edges
6. `fetch()` - 3 edges
7. `wrapExportedHandler()` - 2 edges
8. `wrapWorkerEntrypoint()` - 2 edges
9. `reply()` - 2 edges
10. `readForm()` - 2 edges

## Surprising Connections (you probably didn't know these)
- `wrapExportedHandler()` --calls--> `__facade_register__()`  [INFERRED]
  party-page/.wrangler/tmp/bundle-AEsrMf/middleware-loader.entry.ts → party-page/.wrangler/tmp/dev-YRCGEG/worker.js
- `wrapWorkerEntrypoint()` --calls--> `__facade_register__()`  [INFERRED]
  party-page/.wrangler/tmp/bundle-AEsrMf/middleware-loader.entry.ts → party-page/.wrangler/tmp/dev-YRCGEG/worker.js

## Import Cycles
- None detected.

## Communities (5 total, 1 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.40
Nodes (3): Handler, Serve the local preview and store form entries outside the public directory., SimpleHTTPRequestHandler

### Community 1 - "Community 1"
Cohesion: 0.29
Nodes (6): __facade_invoke__(), __facade_invokeChain__(), fetch(), readForm(), reply(), wrapExportedHandler()

### Community 2 - "Community 2"
Cohesion: 0.29
Nodes (5): __Facade_ScheduledController__, wrapExportedHandler(), wrapWorkerEntrypoint(), __facade_register__(), wrapWorkerEntrypoint()

### Community 3 - "Community 3"
Cohesion: 0.38
Nodes (6): fetch(), formFields, londonClock, readForm(), reply(), surveyFields

## Knowledge Gaps
- **4 isolated node(s):** `__INTERNAL_WRANGLER_MIDDLEWARE__`, `formFields`, `surveyFields`, `londonClock`
  These have ≤1 connection - possible missing edges or undocumented components.
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `__facade_register__()` connect `Community 2` to `Community 1`?**
  _High betweenness centrality (0.135) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `__facade_register__()` (e.g. with `wrapExportedHandler()` and `wrapWorkerEntrypoint()`) actually correct?**
  _`__facade_register__()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `__INTERNAL_WRANGLER_MIDDLEWARE__`, `Serve the local preview and store form entries outside the public directory.`, `formFields` to the rest of the system?**
  _5 weakly-connected nodes found - possible documentation gaps or missing edges._