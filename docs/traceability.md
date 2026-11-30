# Traceability Matrix

| Requirement / Capability | Implementation Module(s) | Automated Verification |
|---|---|---|
| User Auth & JWT Rate Limiting | `apps/api/routes/auth.py`, `apps/api/core/security.py` | `apps/api/tests/test_auth.py` |
| Project CRUD & ZIP Download | `apps/api/routes/projects.py`, `apps/api/schemas/project.py` | `apps/api/tests/test_projects.py` |
| GitHub/ZIP Ingestion & Re-analyze | `apps/api/routes/repositories.py`, `packages/shared/utils/git.py`, `zip.py` | `apps/api/tests/test_repositories.py` |
| Multi-Language AST Parsing | `apps/analyzer/parsers/{python,javascript,go,java}_parser.py` | `apps/analyzer/tests/test_*parser*.py` |
| Graph Metrics, Cycles, Dead Code & Complexity | `packages/shared/graph_algorithms.py`, `apps/analyzer/pipeline.py` | `apps/analyzer/tests/test_algorithms.py`, `test_pipeline.py` |
| Transitive Blast Radius Simulator | `packages/shared/graph_algorithms.py`, `apps/api/routes/graph.py` | `apps/api/tests/test_graph.py`, `apps/analyzer/tests/test_algorithms.py` |
| Hybrid Semantic Code Search | `packages/shared/ai/search.py`, `apps/api/routes/search.py` | `apps/api/tests/test_search.py` |
| RAG Architecture Chat & SSE Streaming | `packages/shared/ai/retriever.py`, `provider.py`, `apps/api/routes/chat.py` | `apps/api/tests/test_chat.py` |
| Interactive Map, CodeViewer & Export | `apps/web/src/app/projects/[id]/architecture/page.tsx`, `CodeViewer.tsx`, `CustomNode.tsx` | `tsc --noEmit` |
| Full E2E Pipeline Workflow | All core modules | `tests/integration/test_full_architecture_flow.py` |
