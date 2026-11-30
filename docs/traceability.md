# Traceability Matrix

| Requirement / Capability | Implementation Module(s) | Automated Verification |
|---|---|---|
| User Auth, Email Normalization & JWT Guards | `apps/api/routes/auth.py`, `core/security.py`, `core/deps.py`, `schemas/user.py` | `apps/api/tests/test_auth.py` |
| Project CRUD, ZIP Download & Orphan-Free Delete | `apps/api/routes/projects.py`, `packages/shared/utils/db_cleanup.py` | `apps/api/tests/test_projects.py` |
| Path Containment, ZIP Bomb/Symlink & Workspace Cleanup | `packages/shared/utils/workspace.py`, `zip.py`, `apps/analyzer/jobs.py` | `apps/api/tests/test_security_utils.py` |
| GitHub/ZIP Ingestion, Re-analyze & Snapshot Diff | `apps/api/routes/repositories.py`, `SnapshotHistoryCard.tsx` | `apps/api/tests/test_repositories.py` |
| Multi-Language Scoped AST Parsing | `apps/analyzer/parsers/{python,javascript,go,java}_parser.py` | `apps/analyzer/tests/test_*parser*.py` |
| File Classification, API Endpoint & DB Model Discovery | `apps/analyzer/pipeline.py`, `apps/analyzer/discovery.py`, `routes/analysis.py` | `apps/analyzer/tests/test_pipeline.py`, `test_analysis.py` |
| Graph Metrics, Cycles, Dead Code & Complexity | `packages/shared/graph_algorithms.py`, `apps/analyzer/pipeline.py` | `apps/analyzer/tests/test_algorithms.py`, `test_pipeline.py` |
| Transitive Blast Radius Simulator | `packages/shared/graph_algorithms.py`, `apps/api/routes/graph.py` | `apps/api/tests/test_graph.py`, `apps/analyzer/tests/test_algorithms.py` |
| Hybrid Semantic Code Search | `packages/shared/ai/search.py`, `apps/api/routes/search.py` | `apps/api/tests/test_search.py` |
| RAG Architecture Chat & SSE Streaming UI | `packages/shared/ai/retriever.py`, `routes/chat.py`, `web/src/lib/chatStream.ts` | `apps/api/tests/test_chat.py`, `tsc --noEmit` |
| Interactive Map, CodeViewer & Export | `apps/web/src/app/projects/[id]/architecture/page.tsx`, `CodeViewer.tsx`, `CustomNode.tsx` | `tsc --noEmit`, `next build` |
| Full E2E Pipeline Workflow | All core modules | `tests/integration/test_full_architecture_flow.py` |
