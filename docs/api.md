# API Reference

Base URL: `http://localhost:8000` (interactive Swagger docs at `/docs`). All endpoints under `/api/projects` and `/api/analysis` require `Authorization: Bearer <token>`.

## Health & Readiness
- `GET /health` — Service liveness check.
- `GET /ready` — Checks database and Redis connectivity (`ANALYSIS_MODE=inline` skips Redis check).

## Authentication & GitHub Connect (`/api/auth`)
- `POST /api/auth/register` — Register user (`email`, `password`). Rate limited `5/minute`.
- `POST /api/auth/login` — OAuth2 password form login returning JWT `access_token`. Rate limited `10/minute`.
- `GET /api/auth/me` — Current authenticated user profile.
- `GET /api/auth/github/status` / `GET /api/auth/github/url` / `POST /api/auth/github/exchange` — GitHub OAuth status & optional code exchange.

## Projects & Sharing (`/api/projects`)
- `POST /api/projects` — Create a project.
- `GET /api/projects` — List projects owned by current user.
- `GET /api/projects/{project_id}` — Fetch single project (includes `is_public` & `share_token`).
- `PATCH /api/projects/{project_id}` — Update project `name` and/or `description`.
- `POST /api/projects/{project_id}/share` / `DELETE /api/projects/{project_id}/share` — Enable/rotate or revoke public share token.
- `DELETE /api/projects/{project_id}` — Delete owned project and cascading snapshots.
- `GET /api/projects/{project_id}/download` — Download analyzed text files as ZIP.

## Repositories, Snapshots & Branch Diffs (`/api/projects`)
- `POST /api/projects/github/repos` — List private & public GitHub repositories via transient PAT.
- `POST /api/projects/{project_id}/repositories/github` — Validate GitHub URL, shallow-clone (optional `branch` & ephemeral `github_token`), and trigger analysis.
- `POST /api/projects/{project_id}/repositories/reanalyze` — Re-clone and re-analyze latest GitHub repository.
- `POST /api/projects/{project_id}/repositories/upload` — Upload `.zip` codebase archive for analysis.
- `GET /api/projects/{project_id}/snapshots` — List recent snapshots and job statuses.
- `GET /api/projects/{project_id}/snapshots/diff` — Compare two snapshots returning file, entity, and finding deltas.
- `POST /api/projects/{project_id}/compare-ref` — Compare two Git branches/refs (`base_ref`, `head_ref`) returning architectural deltas, breaking removals, and a copyable GitHub PR Markdown report.

## Analysis, Security, Churn & Boundary Rules (`/api/analysis`)
- `GET /api/analysis/{job_id}` — Poll specific analysis job status (ownership-enforced).
- `GET /api/analysis/projects/{project_id}/latest-job` — Latest job progress and stage.
- `GET /api/analysis/projects/{project_id}/summary` — Entity, test/generated file, endpoint, and model counts plus language mix and findings.
- `GET /api/analysis/projects/{project_id}/findings` — Detailed findings list (`CIRCULAR_DEPENDENCY`, `HIGH_COMPLEXITY`, `DEAD_CODE`).
- `GET /api/analysis/projects/{project_id}/inventory` — Discovered `ApiEndpoint` routes and `DatabaseEntity` ORM models for latest completed snapshot.
- `GET /api/analysis/projects/{project_id}/security` — Static security & auth exposure audit (secrets masked).
- `GET /api/analysis/projects/{project_id}/churn` — Git commit churn × complexity "Bug Magnet" hotspots & GitHub deep links.
- `GET / POST / PATCH / DELETE /api/analysis/projects/{project_id}/rules` — Manage and evaluate architecture boundary rules.

## Graph, Flows, Tour, Refactor Patch & Search (`/api/projects/{project_id}`)
- `GET /api/projects/{project_id}/graph` — Full node/edge graph annotated with `pagerank`, `ca`, `ce`, and `instability`.
- `GET /api/projects/{project_id}/entities/{entity_id}` — Source snippet, callers, callees, GitHub link, and file churn metrics.
- `POST /api/projects/{project_id}/entities/{entity_id}/impact?max_depth=5` — Transitive upstream blast radius simulation.
- `POST /api/projects/{project_id}/entities/{entity_id}/refactor-patch?mode=...` — Generate downloadable unified diff `.patch` (`safe_remove`, `decouple`, `simplify`).
- `GET /api/projects/{project_id}/flows` & `GET /api/projects/{project_id}/flows/trace` — End-to-end execution flow discovery and trace.
- `GET /api/projects/{project_id}/onboarding-tour` — Guided chaptered onboarding tour.
- `GET /api/projects/{project_id}/search?q=...&limit=10` — Hybrid TF-IDF semantic search across entity names, paths, and code bodies.

## Public Demo & Shared Maps (`/api/public`)
- `GET /api/public/demo` — Provision/return public interactive demo metadata (`token="demo"`).
- `GET /api/public/share/{token}/...` — Read-only endpoints mirroring graph, summary, inventory, entities, impact, refactor-patch, flows, onboarding-tour, security, churn, rules, preview, search, chat, and `badge.svg`.

## AI Architecture Chat (`/api/projects/{project_id}/chat`)
- `POST /api/projects/{project_id}/chat` — Non-streaming RAG response persisted to `ChatSession`.
- `POST /api/projects/{project_id}/chat/stream` — Server-Sent Events (SSE) token stream.
- `GET /api/projects/{project_id}/chat/messages` — Retrieve persisted conversation history.
- `DELETE /api/projects/{project_id}/chat/messages` — Clear conversation history.
