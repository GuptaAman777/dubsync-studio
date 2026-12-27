# Stage 1: Build React + Vite frontend
FROM node:22-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: FastAPI + FFmpeg runtime (non-root)
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg && \
    rm -rf /var/lib/apt/lists/* && \
    useradd -m -u 10001 dubsync

WORKDIR /app
ARG INSTALL_ML_STEMS=false
COPY requirements.txt requirements-ml.txt ./
RUN pip install --no-cache-dir -r requirements.txt && \
    if [ "$INSTALL_ML_STEMS" = "true" ]; then pip install --no-cache-dir -r requirements-ml.txt; fi

COPY --chown=dubsync:dubsync backend/ ./backend/
COPY --chown=dubsync:dubsync docs/ ./docs/
COPY --chown=dubsync:dubsync README.md ./
COPY --from=frontend-builder --chown=dubsync:dubsync /app/frontend/dist ./frontend/dist

RUN mkdir -p /app/data/uploads /app/data/cache/audio /app/data/exports && \
    chown -R dubsync:dubsync /app/data

USER dubsync
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
