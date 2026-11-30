# Deployment Guide

CodeAtlas supports two deployment modes: **Docker Compose** (full local/VM stack) and **Serverless** (Vercel + managed Postgres).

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

## 2. Serverless Deployment (Vercel + Neon/Supabase)
- `vercel.json` exposes FastAPI via `api/index.py` using lightweight root `requirements.txt`.
- Set `ANALYSIS_MODE=inline` so repository ingestion executes without a Redis/Celery daemon.
- Set `LLM_PROVIDER=openai`, `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` for cloud LLM streaming (falls back to deterministic AST synthesis when offline).
- See `DEPLOYMENT_NOTES.md` for full environment variable checklists.
