# Graph Report - KNOCK KNOCK  (2026-12-01)

## Corpus Check
- 2 files · ~348,710 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 6 nodes · 6 edges · 2 communities (0 shown, 2 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `268d2378`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]

## God Nodes (most connected - your core abstractions)
1. `Handler` - 4 edges
2. `Serve the local preview and store form entries outside the public directory.` - 1 edges

## Surprising Connections (you probably didn't know these)
- None detected - all connections are within the same source files.

## Import Cycles
- None detected.

## Communities (2 total, 2 thin omitted)

## Knowledge Gaps
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Handler` connect `Community 0` to `Community 1`?**
  _High betweenness centrality (0.800) - this node is a cross-community bridge._
- **What connects `Serve the local preview and store form entries outside the public directory.` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._