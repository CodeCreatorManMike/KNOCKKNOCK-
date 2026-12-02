# Graph Report - KNOCK KNOCK  (2026-12-02)

## Corpus Check
- 9 files · ~1,325,522 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 48 nodes · 69 edges · 9 communities (6 shown, 3 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `b8d22e17`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]

## God Nodes (most connected - your core abstractions)
1. `fetch()` - 7 edges
2. `__facade_register__()` - 5 edges
3. `runScheduled()` - 5 edges
4. `google()` - 4 edges
5. `mail()` - 4 edges
6. `meeting()` - 4 edges
7. `runScheduled()` - 4 edges
8. `mail()` - 4 edges
9. `Handler` - 4 edges
10. `__Facade_ScheduledController__` - 3 edges

## Surprising Connections (you probably didn't know these)
- `wrapExportedHandler()` --calls--> `__facade_register__()`  [INFERRED]
  party-page/.wrangler/tmp/bundle-AEsrMf/middleware-loader.entry.ts → party-page/.wrangler/tmp/dev-YRCGEG/worker.js
- `wrapWorkerEntrypoint()` --calls--> `__facade_register__()`  [INFERRED]
  party-page/.wrangler/tmp/bundle-AEsrMf/middleware-loader.entry.ts → party-page/.wrangler/tmp/dev-YRCGEG/worker.js

## Import Cycles
- None detected.

## Communities (9 total, 3 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.40
Nodes (3): Handler, Serve the local preview and store form entries outside the public directory., SimpleHTTPRequestHandler

### Community 2 - "Community 2"
Cohesion: 0.25
Nodes (6): __Facade_ScheduledController__, wrapExportedHandler(), wrapWorkerEntrypoint(), __facade_register__(), wrapExportedHandler(), wrapWorkerEntrypoint()

### Community 3 - "Community 3"
Cohesion: 0.38
Nodes (6): fetch(), formFields, londonClock, readForm(), reply(), surveyFields

### Community 5 - "Community 5"
Cohesion: 0.57
Nodes (6): accessToken(), base64(), google(), mail(), meeting(), runScheduled()

### Community 6 - "Community 6"
Cohesion: 0.50
Nodes (5): fetch(), google(), meeting(), readForm(), reply()

### Community 7 - "Community 7"
Cohesion: 0.50
Nodes (4): accessToken(), base64(), mail(), runScheduled()

## Knowledge Gaps
- **5 isolated node(s):** `__INTERNAL_WRANGLER_MIDDLEWARE__`, `formFields`, `surveyFields`, `londonClock`, `Google account setup`
  These have ≤1 connection - possible missing edges or undocumented components.
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `__facade_register__()` connect `Community 2` to `Community 1`?**
  _High betweenness centrality (0.095) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `__facade_register__()` (e.g. with `wrapExportedHandler()` and `wrapWorkerEntrypoint()`) actually correct?**
  _`__facade_register__()` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `__INTERNAL_WRANGLER_MIDDLEWARE__`, `Serve the local preview and store form entries outside the public directory.`, `formFields` to the rest of the system?**
  _6 weakly-connected nodes found - possible documentation gaps or missing edges._