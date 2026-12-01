# Deployment Guide

CodeAtlas supports two deployment modes: **Docker Compose** (full local/VM stack) and **Render Cloud Blueprint** (`render.yaml` + managed PostgreSQL).

## 1. Local & Docker Compose Stack
Services defined in `docker-compose.yml`:
- `postgres` (`postgres:15-alpine`, port `5432`)
- `redis` (`redis:7-alpine`, port `6379`)
- `api` (FastAPI + Git + Alembic, port `8000`)
- `analyzer` (Uvicorn AST service, port `8001`)
- `worker` (Celery background worker + Git)
- `web` (Next.js 14 frontend, port `3000`)

Steps:
1. Copy `.env.example` to `.env`.
2. Start services: `docker compose up --build -d`
3. Apply Alembic migrations: `docker compose exec -w /app/apps/api api alembic upgrade head`
4. Verify readiness at `http://localhost:8000/ready` and UI at `http://localhost:3000`.

## 2. Cloud Deployment (Render Blueprint via `render.yaml`)
- `render.yaml` provisions a managed PostgreSQL database (`codemap-db`), the FastAPI backend (`codemap-api`), and the Next.js 14 frontend (`codemap-web`).
- `codemap-api` uses lightweight `requirements-render.txt`, sets `ANALYSIS_MODE=inline` (running repository ingestion inside the API service without Redis/Celery), and executes `alembic upgrade head` before starting Uvicorn.
- AI provider configuration on `codemap-api`:
  - Google Gemini: set `GEMINI_API_KEY` (optional `GEMINI_MODEL`, default `gemini-1.5-flash`)
  - OpenAI / Groq / OpenRouter: set `LLM_PROVIDER=openai`, `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL`
  - Fallback: without an external key, `synthesize_architecture_fallback` provides deterministic AST, source-code, and graph-grounded answers.
- See `DEPLOYMENT_NOTES.md` for environment variable checklists and operational limits.
