# Security Model

## Authentication & Session Security
- Passwords are hashed using `bcrypt` via `passlib` (`apps/api/core/security.py`).
- Stateless JWT tokens (`HS256`) expire automatically according to `ACCESS_TOKEN_EXPIRE_MINUTES`.
- Sensitive authentication endpoints (`/api/auth/register`, `/api/auth/login`) enforce IP rate limits via `slowapi`.

## Multi-Tenant Ownership Isolation
- Every project, repository, snapshot, analysis job, finding, entity lookup, blast-radius simulation, semantic search, and chat session validates `Project.user_id == current_user.id`.
- `GET /api/analysis/{job_id}` joins `AnalysisJob -> RepositorySnapshot -> Repository -> Project` to prevent cross-tenant IDOR access.
- `GET /api/projects/{project_id}/entities/{entity_id}` validates file and entity ownership against `project.id`.

## Repository Ingestion & Workspace Safety
- **GitHub URL Validation**: `validate_github_url` permits only `https://github.com/<owner>/<repo>` URLs and runs `git clone --depth 1` via `subprocess.run([...], shell=False)` with a 300s timeout to prevent shell injection.
- **ZIP Extraction Guard**: `extract_zip` rejects archive paths attempting directory traversal (`..`) and enforces `MAX_STORED_FILE_BYTES` limits.
- **Path Traversal Prevention**: `get_entity_details` validates workspace file reads with `_is_safe_path` boundary checks.
- **XSS-Safe Code Viewer**: `CodeViewer.tsx` tokenizes source code into React elements rather than injecting raw HTML.
