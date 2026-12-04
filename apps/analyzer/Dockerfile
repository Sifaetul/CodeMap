FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y libpq-dev gcc git && rm -rf /var/lib/apt/lists/*

# Reuse API requirements for now
COPY apps/api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY apps/analyzer/requirements-treesitter.txt .
RUN pip install --no-cache-dir -r requirements-treesitter.txt

COPY apps/analyzer ./apps/analyzer
COPY packages ./packages

ENV PYTHONPATH=/app

CMD ["uvicorn", "apps.analyzer.main:app", "--host", "0.0.0.0", "--port", "8001"]
