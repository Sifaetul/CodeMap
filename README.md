# CodeAtlas (`CodeMap`)

AI-powered software codebase archaeology and architecture intelligence platform. Import any GitHub repository or ZIP archive to explore interactive dependency maps, coupling health metrics, blast-radius simulations, semantic code search, and an AST-grounded AI architecture assistant.

## Live Deployment

Hosted on **Render**:

| Service | Live URL |
|---|---|
| Web App (Frontend) | https://codemap-web.onrender.com |
| API Docs (Swagger) | https://codemap-api-sy3z.onrender.com/docs |
| API Health & Readiness | https://codemap-api-sy3z.onrender.com/health · https://codemap-api-sy3z.onrender.com/ready |

*(Note: Free Render services sleep after inactivity, so the first cold-start request after idle may take ~30–60 seconds.)*

## Key Features

- **Guest Live Demo & Shareable Maps:** Try CodeAtlas immediately without signup at `/share/demo` (`GET /api/public/demo`), generate tokenized read-only public links (`POST /api/projects/{id}/share`), and embed live shields-style SVG status badges (`badge.svg`).
- **Tree-Sitter Polyglot AST & Discovery:** Uses Tree-sitter (`tree-sitter-javascript`, `tree-sitter-typescript`, `tree-sitter-go`, `tree-sitter-java`) with safe regex fallback alongside Python `ast` to parse files, classes, methods, functions, JSX tags, API routes, ORM models, calls, and imports.
- **Interactive Architecture Map:** 60fps HTML5 Canvas visualization (`apps/web`) with `Folders | Files | All` scope toggles, `Structure | Calls | Imports | Health` overlays, hover edge inspection, node dragging with `Ctrl/Cmd+Z` undo, Pre-Delete Impact & Removal simulation, and Mermaid/JSON export.
- **End-to-End Request Flow Tracer & Onboarding Tour:** Trace live execution chains (`API Route → Auth → Service → DB Model`) with animated cyan graph pulses, and onboard engineers interactively via chaptered repository tours (`/onboarding-tour`).
- **Security Lens, Git Churn Hotspots & Architecture Linter:** Detect leaked secrets, injection sinks, and unprotected mutation endpoints (`/security`); rank "Bug Magnets" via Git commit churn × cyclomatic complexity with GitHub & VS Code deep links (`/churn`); and enforce custom layer/cycle/coupling boundary rules (`/rules`).
- **Auto-Refactor Patch Generator & PR Branch Diff Bot:** Generate downloadable unified `.patch` diffs for safe removal, interface decoupling, or simplification (`/refactor-patch`); browse/clone private GitHub repos via ephemeral `GIT_ASKPASS` PATs; and compare branches to generate copyable GitHub PR Markdown comments (`/compare-ref`).
- **AST-Grounded AI Assistant:** Floating `ChatWidget` with SSE token streaming (`/chat/stream`), conversation history, syntax-formatted `ChatMarkdown` code blocks, and direct **Ask AI** launch across Entity Viewer, Security findings, Boundary Violations, and Tours.
  - Supports **Google Gemini** (`GEMINI_API_KEY`), **OpenAI / Groq** (`LLM_PROVIDER=openai`, `LLM_API_KEY`), **local Ollama** (`OLLAMA_BASE_URL`), and deterministic AST/call-graph synthesis when offline.

## Repository Structure

```text
├── apps/
│   ├── api/         # FastAPI REST & SSE backend + Alembic migrations
│   ├── analyzer/    # Polyglot AST parsers, discovery, graph metrics & pipeline
│   ├── worker/      # Celery background ingestion worker
│   └── web/         # Next.js 14 (App Router) + Tailwind frontend
├── packages/
│   └── shared/      # SQLAlchemy models, database session, graph algorithms & AI/RAG engine
├── docs/            # Architecture, API reference, security & deployment docs
├── docker-compose.yml
├── render.yaml      # Render Blueprint (Postgres + FastAPI + Next.js)
└── requirements-render.txt
```

## Local Setup (Docker Compose)

### Requirements
- Docker & Docker Compose
- Node.js 20+ and Python 3.11+ (for local CLI checks outside Docker)
- Optional: Ollama or a Gemini/Groq/OpenAI API key for cloud LLM responses

### Steps
1. Clone the repository and enter the project directory:
   ```bash
   git clone https://github.com/Sifaetul/CodeMap.git
   cd CodeMap
   ```
2. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```
3. Build and start all services (`postgres`, `redis`, `api`, `analyzer`, `worker`, `web`):
   ```bash
   docker compose up --build -d
   ```
4. Apply database migrations:
   ```bash
   docker compose exec -w /app/apps/api api alembic upgrade head
   ```
5. Verify the running application:
   - Frontend: `http://localhost:3000`
   - API Swagger Docs: `http://localhost:8000/docs`
   - API Health: `http://localhost:8000/health`

## Deploy on Render

This repository includes [render.yaml](render.yaml) to deploy **CodeAtlas** on Render (`codemap-db` PostgreSQL + `codemap-api` FastAPI service + `codemap-web` Next.js frontend):

1. In the Render Dashboard, create a **New Blueprint** connected to this repository (`main` branch).
2. Review the generated services (`codemap-db`, `codemap-api`, `codemap-web`):
   - `codemap-api` installs `requirements-render.txt`, runs `alembic upgrade head` on startup, enables `ANALYSIS_MODE=inline` (no Redis/Celery worker required), and restricts CORS via `CORS_ORIGINS` / `CORS_ORIGIN_REGEX`.
   - `codemap-web` builds `apps/web` (`npm ci && npm run build`) with `RENDER_API_HOST` automatically wired to `codemap-api`.
3. Optionally set `GEMINI_API_KEY` (or `LLM_PROVIDER=openai` + `LLM_API_KEY` + `LLM_BASE_URL` + `LLM_MODEL`) on `codemap-api` for live LLM chat responses; without an external key, built-in AST & graph synthesis remains active.

See [docs/deployment.md](docs/deployment.md) and [DEPLOYMENT_NOTES.md](DEPLOYMENT_NOTES.md) for details.

## Verification & Tests

- Backend API test suite (inside the API container):
  ```bash
  docker compose exec -e PYTHONPATH=/app api pytest /app/apps/api/tests -v
  ```
- Frontend TypeScript check:
  ```bash
  cd apps/web && ./node_modules/.bin/tsc --noEmit
  ```

## Documentation

- [System Architecture](docs/architecture.md)
- [API Reference](docs/api.md)
- [Analysis Methodology](docs/analysis-methodology.md)
- [Deployment Guide](docs/deployment.md)
- [Security](docs/security.md)
- [Feature Matrix](docs/feature-matrix.md)
