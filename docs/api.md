# API Reference

Base URL: `http://localhost:8000` (interactive Swagger docs at `/docs`). All endpoints under `/api/projects` and `/api/analysis` require `Authorization: Bearer <token>`.

## Health & Readiness
- `GET /health` — Service liveness check.
- `GET /ready` — Checks database and Redis connectivity (`ANALYSIS_MODE=inline` skips Redis check).

## Authentication (`/api/auth`)
- `POST /api/auth/register` — Register user (`email`, `password`). Rate limited `5/minute`.
- `POST /api/auth/login` — OAuth2 password form login returning JWT `access_token`. Rate limited `10/minute`.
- `GET /api/auth/me` — Current authenticated user profile.

## Projects (`/api/projects`)
- `POST /api/projects` — Create a project.
- `GET /api/projects` — List projects owned by current user.
- `GET /api/projects/{project_id}` — Fetch single project.
- `PATCH /api/projects/{project_id}` — Update project `name` and/or `description`.
- `DELETE /api/projects/{project_id}` — Delete owned project and cascading snapshots.
- `GET /api/projects/{project_id}/download` — Download analyzed text files as ZIP.

## Repositories & Snapshots (`/api/projects/{project_id}`)
- `POST /api/projects/{project_id}/repositories/github` — Validate GitHub URL, shallow-clone repo, and trigger analysis.
- `POST /api/projects/{project_id}/repositories/reanalyze` — Re-clone and re-analyze latest GitHub repository.
- `POST /api/projects/{project_id}/repositories/upload` — Upload `.zip` codebase archive for analysis (streaming size check + symlink/traversal rejection).
- `GET /api/projects/{project_id}/snapshots` — List recent snapshots and job statuses.
- `GET /api/projects/{project_id}/snapshots/diff` — Compare two snapshots (`base_id`, `head_id`, or latest pair) returning file, entity, and finding deltas.

## Analysis (`/api/analysis`)
- `GET /api/analysis/{job_id}` — Poll specific analysis job status (ownership-enforced).
- `GET /api/analysis/projects/{project_id}/latest-job` — Latest job progress and stage.
- `GET /api/analysis/projects/{project_id}/summary` — Entity, test/generated file, endpoint, and model counts plus language mix and findings.
- `GET /api/analysis/projects/{project_id}/findings` — Detailed findings list (`CIRCULAR_DEPENDENCY`, `HIGH_COMPLEXITY`, `DEAD_CODE`).
- `GET /api/analysis/projects/{project_id}/inventory` — Discovered `ApiEndpoint` routes and `DatabaseEntity` ORM models for latest completed snapshot.

## Graph, Impact & Search (`/api/projects/{project_id}`)
- `GET /api/projects/{project_id}/graph` — Full node/edge graph annotated with `pagerank`, `ca`, `ce`, and `instability`.
- `GET /api/projects/{project_id}/entities/{entity_id}` — Source snippet, callers, and callees (`folder-*`, `file-*`, or entity UUID).
- `POST /api/projects/{project_id}/entities/{entity_id}/impact?max_depth=5` — Transitive upstream blast radius simulation.
- `GET /api/projects/{project_id}/search?q=...&limit=10` — Hybrid TF-IDF semantic search across entity names, paths, and code bodies.

## AI Architecture Chat (`/api/projects/{project_id}/chat`)
- `POST /api/projects/{project_id}/chat` — Non-streaming RAG response persisted to `ChatSession`.
- `POST /api/projects/{project_id}/chat/stream` — Server-Sent Events (SSE) token stream.
- `GET /api/projects/{project_id}/chat/messages` — Retrieve persisted conversation history.
- `DELETE /api/projects/{project_id}/chat/messages` — Clear conversation history.
