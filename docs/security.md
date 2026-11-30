# Security Model

## Authentication & Session Security
- Passwords are hashed using `bcrypt` (`apps/api/core/security.py`), enforcing `6–72` byte bounds on registration (`UserCreate`) and case-insensitive normalized emails (`strip().lower()`).
- Stateless JWT tokens (`HS256`) use timezone-aware UTC timestamps (`datetime.now(timezone.utc)`); `SECRET_KEY` fails fast if unset when `ENV=production`, and malformed UUID `sub` claims cleanly return HTTP `401`.
- Sensitive authentication endpoints (`/api/auth/register`, `/api/auth/login`) enforce IP rate limits via `slowapi`.

## Multi-Tenant Ownership Isolation & Data Hygiene
- Every project, repository, snapshot, analysis job, finding, inventory query, snapshot diff, entity lookup, blast-radius simulation, semantic search, and chat session validates `Project.user_id == current_user.id`.
- `GET /api/analysis/{job_id}` joins `AnalysisJob -> RepositorySnapshot -> Repository -> Project` to prevent cross-tenant IDOR access.
- `GET /api/projects/{project_id}/entities/{entity_id}` and `/snapshots/diff` validate ownership against `project.id`.
- `delete_project_records` (`packages/shared/utils/db_cleanup.py`) purges child rows in leaf-to-parent order so project deletion leaves zero orphans even on SQLite.

## Repository Ingestion & Workspace Safety
- **GitHub URL Validation**: `validate_github_url` permits only `https://github.com/<owner>/<repo>` URLs and runs `git clone --depth 1` via `subprocess.run([...], shell=False)` with a 300s timeout.
- **ZIP Extraction Guard**: `upload_zip_repository` and `extract_zip` enforce streaming byte limits (`MAX_ZIP_SIZE = 50 MB`, `MAX_EXTRACTED_SIZE = 200 MB`), reject symbolic link ZIP entries (`0o120000`), block traversal paths, and preserve the `512 KB` DB storage limit (`MAX_STORED_FILE_BYTES`).
- **Path Containment & Cleanup**: All workspace containment checks (`is_safe_path`, `_is_safe_path`, `read_snapshot_file`, `cleanup_workspace`) delegate to `is_within_directory` (`os.path.realpath` + `os.path.commonpath`), preventing sibling prefix-collision bypasses. Managed workspaces under `WORKSPACES_ROOT` are automatically cleaned up after jobs finish, on ingestion errors, and on project deletion.
- **XSS-Safe Code Viewer**: `CodeViewer.tsx` tokenizes source code into React elements rather than injecting raw HTML.
