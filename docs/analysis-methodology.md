# Analysis Methodology

CodeAtlas runs a deterministic 4-phase static analysis pipeline (`apps/analyzer/pipeline.py`):

## Phase 1: Workspace Scanning (`scanner.py`)
- Walks the cloned or extracted directory while skipping build/dependency directories (`.git`, `node_modules`, `venv`, `.venv`, `__pycache__`, `dist`, `build`).
- Stores text file metadata and content (up to `MAX_STORED_FILE_BYTES = 512 KB`) directly in PostgreSQL (`files.content`) so source inspection and ZIP export continue working on ephemeral serverless hosts.

## Phase 2: Polyglot Parsing (`apps/analyzer/parsers/`)
- **Python (`python_parser.py`)**: Uses Python's native `ast` module to extract classes, functions/methods, imports, and call sites with line spans.
- **JavaScript / TypeScript (`javascript_parser.py`)**: Extracts ESM/CommonJS imports, classes, function declarations, arrow functions, and call sites.
- **Go (`go_parser.py`)** & **Java (`java_parser.py`)**: Extract packages/imports, structs/classes/interfaces, functions/methods, and call sites using shared brace-matching utilities (`brace_utils.py`).
- **Complexity Check**: Computes McCabe-style cyclomatic complexity (`compute_cyclomatic_complexity`) per function/method and flags functions with complexity >= 10 (`HIGH_COMPLEXITY`).

## Phase 3: Dependency & Call Graph Construction
- **Module Imports**: Resolves Python dotted imports as well as JS/TS relative (`./`, `../`) and alias (`@/`) paths via `_resolve_import_target`.
- **Collision-Free Call Resolution**: Resolves calls in priority order: (1) local file scope, (2) explicit imported module scope, (3) unique global symbol match.

## Phase 4: Graph Algorithms (`packages/shared/graph_algorithms.py`)
- **Circular Dependencies**: Tarjan's Strongly Connected Components (`detect_cycles`) identifies multi-node dependency cycles.
- **Centrality**: Power-iteration `compute_pagerank` (`d = 0.85`) identifies critical core entities.
- **Coupling & Instability**: Computes Afferent ($C_a$), Efferent ($C_e$), and Instability index $I = C_e / (C_a + C_e)$.
- **Dead Code**: Flags zero in-degree entities excluding detected entrypoints (`main`, `index`, `app`, `server`, `App`, `handler`).
- **Blast Radius Simulation**: Reverse BFS (`compute_blast_radius`) computes direct (1-hop) and transitive upstream dependents when a component changes.
