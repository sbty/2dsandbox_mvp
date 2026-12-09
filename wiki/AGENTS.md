# Wiki Maintenance Schema

## Purpose

Maintain this wiki as a source-grounded, interlinked knowledge base for the game project.

## Rules

1. Never edit `raw/` after creation.
2. Add or update a page only when it has a source record or is explicitly marked `status: hypothesis`.
3. Preserve user decisions as `status: decided`; do not silently reinterpret them.
4. Update `index.md` and append one entry to `log.md` for every ingest or material wiki change.
5. Add at least one meaningful internal wiki link to every non-index wiki page.
6. Flag contradictions; do not resolve them by deleting an older claim.
7. Do not write application code from wiki maintenance requests unless explicitly asked.

## Page frontmatter

```yaml
---
type: concept | decision | source-summary | source-record
status: decided | hypothesis | researched
updated: YYYY-MM-DD
sources:
  - [[sources/karpathy-llm-wiki]]
---
```

## Operations

- **Ingest**: record source → summarize source → update linked concepts/decisions → index → log.
- **Query**: read `index.md`, then linked pages; cite the relevant source page.
- **Lint**: find broken links, orphan pages, stale hypotheses, uncited factual claims, and unresolved contradictions.
