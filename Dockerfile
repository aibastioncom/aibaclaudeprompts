# ----- Stage 1: build the frontend static bundle -----
FROM node:20-alpine AS frontend-builder
WORKDIR /build/frontend

COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install

COPY frontend/ ./
RUN npx expo export --platform web --output-dir dist

# ----- Stage 2: runtime (Python + static bundle) -----
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/data

WORKDIR /app

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY utils/ /app/utils/
COPY backend/ /app/backend/

COPY --from=frontend-builder /build/frontend/dist /app/frontend_dist

# Path.home() resolves via HOME=/data, so CLAUDE_PROJECTS_DIR becomes
# /data/.claude/projects. Bind-mount the host's ~/.claude/projects here.
RUN mkdir -p /data/.claude/projects

ENV AIBACLAUDEPROMPTS_FRONTEND_DIST=/app/frontend_dist

EXPOSE 8765
WORKDIR /app/backend
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8765"]
