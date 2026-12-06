FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    HOST=0.0.0.0 \
    PORT=5000

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend /app/backend
COPY ml_engine /app/ml_engine
COPY scripts /app/scripts
COPY sample_data /app/sample_data

RUN mkdir -p /app/storage/uploads /app/ml_engine/artifacts/history /app/ml_engine/artifacts/models \
    && python /app/scripts/build_demo_features.py

EXPOSE 5000

CMD ["gunicorn", "--chdir", "/app/backend", "--bind", "0.0.0.0:5000", "--workers", "2", "--threads", "4", "--timeout", "180", "wsgi:app"]
