# CodeMap: Render Deployment Notes

Deployment configuration for running **CodeAtlas (`CodeMap`)** on **Render** (`free` tier) as well as **Docker Compose** for local development.

## Live Links
| Service | URL |
|---|---|
| Web App (`codemap-web`) | https://codemap-web.onrender.com |
| Backend API (`codemap-api`) | https://codemap-api-sy3z.onrender.com |
| API Swagger Docs | https://codemap-api-sy3z.onrender.com/docs |
| API Health / Ready | https://codemap-api-sy3z.onrender.com/health · https://codemap-api-sy3z.onrender.com/ready |

## Services & Architecture on Render

| Part | Render Resource | Notes |
|---|---|---|
| Next.js frontend (`apps/web`) | Web Service `codemap-web` (`runtime: node`) | Root dir `apps/web`, builds via `npm ci && npm run build` |
| FastAPI backend (`apps/api`, `apps/analyzer`, `packages`) | Web Service `codemap-api` (`runtime: python`) | Installs `requirements-render.txt`, runs `alembic upgrade head` on start |
| Postgres | Render PostgreSQL `codemap-db` | Connection string injected automatically via `DATABASE_URL` |
| Analysis jobs | Inline mode (`ANALYSIS_MODE=inline`) | Runs analysis without requiring separate Redis/Celery services |
| AI chat | Gemini / Groq / OpenAI or AST fallback | Uses `GEMINI_API_KEY`, `LLM_API_KEY`, or built-in AST + graph synthesis |

## Environment Variables

### `codemap-api`
- `DATABASE_URL`: injected automatically from `codemap-db` (`postgres://` URLs are normalized for SQLAlchemy in `packages/shared/database.py` and `apps/api/alembic/env.py`).
- `SECRET_KEY`: generated secret key used to sign JWT tokens.
- `ENV=production`
- `ANALYSIS_MODE=inline`
- `PYTHONPATH=.`
- `CORS_ORIGINS`: frontend origin (plus `CORS_ORIGIN_REGEX` / `RENDER_WEB_HOST` support in `apps/api/main.py`).
- Optional LLM configuration:
  - **Google Gemini:** `GEMINI_API_KEY=<your key>`, optional `GEMINI_MODEL=gemini-1.5-flash`
  - **OpenAI / Groq / compatible:** `LLM_PROVIDER=openai`, `LLM_BASE_URL=https://api.groq.com/openai/v1`, `LLM_API_KEY=<your key>`, `LLM_MODEL=llama-3.1-8b-instant`

### `codemap-web`
- `RENDER_API_HOST`: automatically injected by `render.yaml` from `codemap-api` and converted to `https://<host>` in `apps/web/next.config.js` (or set `NEXT_PUBLIC_API_URL=https://<api-service>.onrender.com` explicitly).
- `NEXT_TELEMETRY_DISABLED=1`

## Operational Notes
- Render Free Web Services spin down after inactivity, so the first request after idle may take ~30–60 seconds to cold-start.
- `requirements-render.txt` omits heavy local ML dependencies (`sentence-transformers` / PyTorch) so the backend fits comfortably within Render Free 512 MB RAM while retaining full pure-Python TF-IDF search and AST/graph RAG.
- `packages/shared/utils/git.py` supports GitHub tarball download fallback when `git` is unavailable, and `files.content` stores up to 512 KB per file in PostgreSQL for persistent code viewing and AI walkthroughs across ephemeral container restarts.
