# Analysis Methodology

CodeAtlas runs a deterministic 4-phase static analysis pipeline (`apps/analyzer/pipeline.py`):

## Phase 1: Workspace Scanning (`scanner.py`)
- Walks the cloned or extracted directory while skipping build/dependency directories (`.git`, `node_modules`, `venv`, `.venv`, `__pycache__`, `dist`, `build`).
- Classifies `File.is_test` (`tests/`, `test_*.py`, `*.test.*`, `*.spec.*`, `*Test.java`) and `File.is_generated` (bundles, lockfiles, generated artifacts), storing text content strictly up to `MAX_STORED_FILE_BYTES = 512 KB` in PostgreSQL (`files.content`) while preserving parsing for larger source files.

## Phase 2: Polyglot Parsing & Discovery (`apps/analyzer/parsers/`, `discovery.py`)
- **Python (`python_parser.py`)**: Uses recursive Python AST traversal tracking class scopes (`qualified_name`, `is_async`, `is_self_call`) so identically named methods across classes in the same file remain distinct.
- **JavaScript / TypeScript (`javascript_parser.py`)**: Extracts ESM/CommonJS imports, classes, function declarations, arrow functions, and call sites.
- **Go (`go_parser.py`)** & **Java (`java_parser.py`)**: Extract packages/imports, structs/classes/interfaces, functions/methods, and call sites using shared brace-matching utilities (`brace_utils.py`).
- **Endpoint & Model Discovery (`discovery.py`)**: Extracts FastAPI/Flask decorators, Express/Next.js App Router handlers, Spring mappings (`ApiEndpoint`), and SQLAlchemy/ORM/JPA models (`DatabaseEntity`).
- **Complexity Check**: Computes McCabe-style cyclomatic complexity (`compute_cyclomatic_complexity`) per non-generated function/method and flags functions with complexity >= 10 (`HIGH_COMPLEXITY`).

## Phase 3: Dependency & Call Graph Construction
- **Module Imports**: Resolves Python dotted imports as well as JS/TS relative (`./`, `../`) and alias (`@/`) paths via `_resolve_import_target`.
- **Collision-Free Call Resolution**: Resolves calls in priority order: (0) same-class `self`/`cls` qualified scope, (1) local file scope, (2) explicit imported module scope, (3) unique global symbol match.

## Phase 4: Graph Algorithms (`packages/shared/graph_algorithms.py`)
- **Circular Dependencies**: Tarjan's Strongly Connected Components (`detect_cycles`) identifies multi-node dependency cycles.
- **Centrality**: Power-iteration `compute_pagerank` (`d = 0.85`) identifies critical core entities.
- **Coupling & Instability**: Computes Afferent ($C_a$), Efferent ($C_e$), and Instability index $I = C_e / (C_a + C_e)$.
- **Dead Code**: Flags zero in-degree non-generated entities excluding detected entrypoints (`main`, `index`, `app`, `server`, `App`, `handler`, test files, API route handlers, and ORM models).
- **Blast Radius Simulation**: Reverse BFS (`compute_blast_radius`) computes direct (1-hop) and transitive upstream dependents when a component changes.
