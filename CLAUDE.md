# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Query Visualizer — a Vue 3 SPA that parses SQL (MySQL, ClickHouse) and MongoDB aggregation pipelines into a unified AST and renders three visualization modes: D3 tree, Vue Flow execution-flow DAG, and step-by-step explainer cards. Bidirectional highlighting links editor selections to visualization nodes and vice versa.

## Commands

```bash
npm run dev       # Vite dev server (hot reload)
npm run build     # TypeScript check + Vite production build → dist/
npm run preview   # Preview production build locally
npx tsc --noEmit  # Type-check only (strict mode, no unused locals/params)
```

No test framework is configured.

## Architecture

### Data Flow

```
Query text → Parser (dialect-specific) → ParseResult { ast: UnifiedAstNode, sourceMap, errors }
  → Transformer (mode-specific) → Visualization data (TreeNode | FlowGraph | ExplainerStep[])
  → Vue component renders visualization
```

All three dialects normalize to the same `UnifiedAstNode` tree (defined in `src/parsers/types.ts`), enabling dialect-agnostic transformers and visualizations.

### Parser Layer (`src/parsers/`)

- **`types.ts`** — Core types: `UnifiedAstNode`, `ParseResult`, `AstNodeType` enum, `SourceRange`, `Parser` interface
- **`parserFactory.ts`** — `createParser(dialect)` factory
- **MySQL** (`mysql/index.ts`, ~1000 lines) — Uses `node-sql-parser`. Recursive `walkStatement` → `walkSelect` → `walkFrom`/`walkJoin`/`walkWhere`/`walkColumns` etc. Source mapping via case-insensitive substring search.
- **ClickHouse** (`clickhouse/index.ts`, ~750 lines) — **Pre-process** (strip FINAL/PREWHERE/SAMPLE/FORMAT/SETTINGS, rewrite quantile double-paren syntax) → delegate to MySQL parser → **post-annotate** CH-specific functions from a 100+ function registry. Uses a piece-table offset mapper to translate positions back to original query. Falls back to regex-based parsing if MySQL parser fails.
- **MongoDB** (`mongodb/index.ts`) — Uses `jsonc-parser`. Maps aggregation pipeline stages, accumulators, and operators to AST nodes.

### Transformer Layer (`src/transformers/`)

- **`astToTree.ts`** — AST → D3 `TreeNode` hierarchy
- **`astToFlow.ts`** — AST → `FlowGraph` (nodes + edges). SQL uses execution-order spine (CTE→FROM→JOIN→WHERE→GROUP BY→HAVING→SELECT→WINDOW→UNION→ORDER BY→LIMIT). MongoDB uses linear pipeline ordering.
- **`astToSteps.ts`** — AST → `ExplainerStep[]` with human-readable descriptions per clause/stage

### State (`src/stores/`)

Three Pinia stores:
- **`queryStore`** — dialect, query text, parseResult, errors. `setQuery()` debounces 300ms before auto-parsing.
- **`visualizationStore`** — mode (`ast-tree`|`execution-flow`|`step-explainer`), selectedNodeId, hoveredNodeId, collapsedNodes
- **`themeStore`** — dark mode toggle, persists to localStorage

### Bidirectional Highlighting (`src/composables/useHighlightSync.ts`)

- **Editor → Viz:** mouseup/keyup on CodeMirror DOM → `findNodeAtOffset()` (depth-first search through AST) → `vizStore.selectNode()`
- **Viz → Editor:** watch selectedNodeId → look up `SourceRange` in sourceMap → dispatch `setHighlight` CodeMirror StateEffect

### CodeMirror Extensions (`src/codemirror/`)

- **`highlightExtension.ts`** — `setHighlight` StateEffect + StateField that applies `Decoration.mark` ranges
- **`errorExtension.ts`** — Converts `ParseError[]` to CodeMirror lint diagnostics (inline squiggles)

## Key Conventions

- All parsers must implement the `Parser` interface and normalize output to `UnifiedAstNode`
- `SourceRange` (`{ from, to }`) offsets refer to the **original** query text (ClickHouse's offset mapper handles this for preprocessed queries)
- Node IDs are generated during parsing and used consistently across stores, transformers, and components for selection/highlighting
- CSS custom properties in `src/style.css` define theme colors for both editor and visualization nodes; Tailwind uses `class`-based dark mode
- Components under `src/components/visualization/` are organized by mode: `ast-tree/`, `execution-flow/`, `step-explainer/`
