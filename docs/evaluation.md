# Evaluation & Verification Report

## Automated Test Coverage
All backend, static analysis, and end-to-end integration tests execute via `pytest` against an isolated SQLite test database (using `JSONType` dialect compatibility for `JSONB` columns).

| Suite | Scope | Observed Result |
|---|---|---|
| `apps/api/tests/` | Auth normalization/bounds/JWT guards, Projects CRUD + cascade orphan checks, Repositories/Snapshots + Diff, Graph, Blast Radius, Semantic Search, Chat RAG, Security Utils (Zip-Slip/symlink/bomb/workspace cleanup) | Verified passing (35 tests) |
| `apps/analyzer/tests/` | Tarjan SCC cycles, PageRank, Ca/Ce Coupling, Dead Code exclusion for tests, Blast Radius BFS, Cyclomatic Complexity, Scoped Python/JS/TS/Go/Java parsers, Endpoint/Model discovery, Pipeline 512KB cap | Verified passing (18 tests) |
| `tests/integration/` | Full end-to-end flow: Register -> Project -> Polyglot Pipeline -> Graph -> Impact -> Semantic Search -> Chat -> ZIP Download | Verified passing (1 test) |
| **Combined Pytest Run** | `pytest apps/api/tests/ apps/analyzer/tests/ tests/integration/` | **54 passed in 28.43s** |
| **Frontend Typecheck & Build** | `./node_modules/.bin/tsc --noEmit && npm run build` in `apps/web` | **Exit code 0 (9/9 routes)** |

## Algorithm & Security Correctness Checks
- **Collision-Free Resolution**: Same-named functions in distinct modules (`utils/common.py::execute` vs `service/handler.py::execute`) and same-named methods in distinct classes (`Alpha.run` vs `Beta.run`) resolve to their exact targets without overwriting.
- **Cycle Safety**: Both `detect_cycles` (Tarjan SCC) and `compute_blast_radius` (visited-set BFS) terminate deterministically on cyclic call graphs.
- **Hybrid Search Precision**: Natural language / comment queries (e.g., `"HMAC signature"`, `"bcrypt salt"`) rank the corresponding implementation entity first even when the query terms do not appear in the symbol name.
- **Containment & Resource Hygiene**: Path prefix collisions (`snap1_evil` vs `snap1`), ZIP traversal/symlink/decompression bomb attacks, >512KB DB content bypasses, and SQLite cascade delete orphans are all covered by regression tests.
