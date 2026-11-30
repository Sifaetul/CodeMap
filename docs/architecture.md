# System Architecture

CodeAtlas (CodeMap) is a multi-service software codebase archaeology and architecture intelligence platform.

## High-Level Architecture

```mermaid
flowchart LR
  User["Browser (Next.js 14)"] -->|HTTP / SSE| API["FastAPI Service (apps/api)"]
  API -->|SQLAlchemy| DB[("PostgreSQL / SQLite")]
  API -->|Task Queue| Redis[("Redis Broker")]
  Redis -->|Consume| Worker["Celery Worker (apps/worker)"]
  Worker -->|Execute| Analyzer["AST & Graph Pipeline (apps/analyzer)"]
  Analyzer -->|Persist Entities, Edges & Findings| DB
  API -->|RAG Context + Stream| LLM["Ollama / OpenAI-Compatible Provider"]
```

## Components

1. **Web Client (`apps/web`)**: Next.js 14 App Router UI featuring the Night Sky theme, React Flow interactive dependency/call map, Trie-based client search, syntax-highlighted `CodeViewer`, Blast Radius simulator, and streaming SSE AI chat.
2. **Backend API (`apps/api`)**: FastAPI REST + SSE service handling JWT auth, project CRUD, repository ingestion, graph serialization, impact analysis, hybrid semantic code search, and RAG chat persistence.
3. **Analyzer & Worker (`apps/analyzer`, `apps/worker`)**: Asynchronous Celery workers (with `ANALYSIS_MODE=inline` fallback for serverless hosts) scanning workspaces, parsing polyglot ASTs, resolving cross-file calls/imports, and running graph metrics.
4. **Shared Kernel (`packages/shared`)**: SQLAlchemy models, `JSONType` dialect variant (PostgreSQL `JSONB` / SQLite `JSON`), `graph_algorithms.py`, workspace utilities, and AI provider/retriever/search modules.
