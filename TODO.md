# CodeAtlas Upgrade Roadmap & State Tracking

## Phase 1: Critical Stability & Core Bug Fixes [COMPLETED]
- [x] 1.1 Non-blocking background task ingestion in `apps/api/routes/repositories.py` (Removed `task.get(timeout=30)`)
- [x] 1.2 Qualified entity resolution in `apps/analyzer/pipeline.py` (Prevent cross-file function collisions)
- [x] 1.3 Fix `/entities/{entity_id}` endpoint in `apps/api/routes/graph.py` to handle `file-*` and `folder-*` IDs without 422 crash
- [x] 1.4 Persist module imports to `Dependency` table in `apps/analyzer/pipeline.py`
- [x] 1.5 Add workspace path traversal security checks in `get_entity_details`
- [x] 1.6 Verification & Cross-check: 12/12 Unit/Integration tests passing (FastAPI + Analyzer pipeline + SQLite/Postgres compatibility)
- [x] 1.7 Frontend TypeScript typecheck 100% clean (`tsc --noEmit` exit code 0)

## Phase 2: Engine Expansion (Polyglot AST & Deep Graph Algorithms) [COMPLETED]
- [x] 2.1 Multi-language AST parsing (Python + TypeScript/JavaScript Parser & Registry)
- [x] 2.2 Deep graph metrics: Dead code / Orphan node detection, PageRank centrality, Afferent/Efferent coupling ($C_a, C_e, I$)
- [x] 2.3 Expose findings API (`GET /api/analysis/projects/{project_id}/findings`) & annotate graph nodes with PageRank + Coupling
- [x] 2.4 Verification & Cross-check: 20/20 Unit/Integration tests passing in Docker test runner
- [x] 2.5 Frontend TypeScript compilation verified 100% clean

## Phase 3: AI Intelligence (Real Vector RAG & Streaming) [COMPLETED]
- [x] 3.1 Real RAG Context Retriever & Prompt Builder (`packages/shared/ai/retriever.py`)
- [x] 3.2 Ollama LLM provider with token-by-token streaming & intelligent AST fallback (`packages/shared/ai/provider.py`)
- [x] 3.3 Chat persistence: Sessions and Messages saved to PostgreSQL (`ChatSession` & `ChatMessage`)
- [x] 3.4 Streaming endpoint (`POST /chat/stream`) with Server-Sent Events (SSE)
- [x] 3.5 Conversation history endpoints (`GET/DELETE /chat/messages`) & frontend auto-restore on mount
- [x] 3.6 Verification & Cross-check: 23/23 Unit/Integration tests passing (100% Pass Rate)

## Phase 4: UI/UX & Frontend Polish [COMPLETED]
- [x] 4.1 Unify design system & theme across dashboard and graph
- [x] 4.2 High-FPS HTML5 Canvas architecture map with LOD, type filters, node dragging, and undo
- [x] 4.3 Rich code viewer with syntax highlighting, line numbers, and copy in node details panel

## Phase 5: Interactive Sandboxes, Flows, Security & Polyglot AST [COMPLETED]
- [x] 5.1 Guest Live Demo Playground (`/share/demo`), Public Share Links (`/share/[token]`), and embeddable `badge.svg`
- [x] 5.2 End-to-End Request Flow Tracer (`API Route -> Auth -> Service -> DB`) with cyan animated flow overlay
- [x] 5.3 Guided 5-Minute Codebase Onboarding Tour (`OnboardingTourCard`)
- [x] 5.4 Security & Auth Exposure Audit Lens (`/security`, secret masking, unprotected route checks)
- [x] 5.5 Tree-sitter Polyglot AST upgrade (`JS/TS/TSX`, `Go`, `Java`) with safe regex fallback

## Phase 6: Churn Hotspots, Architecture Linter, Patches & Private GitHub PR Diffs [COMPLETED]
- [x] 6.1 Git Churn Hotspots ("Bug Magnet Detector") + GitHub blob & VS Code deep links
- [x] 6.2 Architecture Boundary Rules Linter (`ArchitectureRule` model, presets, custom rules, red edge violations)
- [x] 6.3 AI/AST Auto-Refactor Unified Diff (`.patch`) Generator modal & API
- [x] 6.4 Private GitHub repo connect (`GIT_ASKPASS` / OAuth / repo browser) & PR Branch Architecture Diff Bot
- [x] 6.5 Verification & Cross-check: All 72 analyzer & API unit/integration tests + `tsc --noEmit` passing
