#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> CodeZapCRM — setup local"

if [ ! -f .env ]; then
  echo "==> A criar .env a partir de .env.example"
  cp .env.example .env
fi

echo "==> A instalar dependências (npm workspaces)"
npm install

echo "==> A subir Postgres + Redis + WAHA"
docker compose -f infrastructure/docker/docker-compose.dev.yml --env-file .env up -d

echo "==> A aguardar Postgres..."
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' .env | cut -d= -f2- || true)"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' .env | cut -d= -f2- || true)"
POSTGRES_USER="${POSTGRES_USER:-codezap}"
POSTGRES_DB="${POSTGRES_DB:-codezap}"

for _ in $(seq 1 30); do
  if docker compose -f infrastructure/docker/docker-compose.dev.yml exec -T postgres \
    pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "==> A aplicar migrações"
npm run db:migrate

echo "==> A popular dados de demonstração"
npm run db:seed

API_PORT="$(grep -E '^API_PORT=' .env | cut -d= -f2- || true)"
WAHA_PORT="$(grep -E '^WAHA_PORT=' .env | cut -d= -f2- || true)"
API_PORT="${API_PORT:-3333}"
WAHA_PORT="${WAHA_PORT:-3000}"

cat <<EOF

==> Setup concluído.

Arranca os serviços em terminais separados:
  npm run dev:api
  npm run dev:worker
  npm run dev:web

Ou tudo de uma vez:
  npm run dev

Login demo:
  admin@codezap.local / admin123
  agente@codezap.local / agent123

WAHA:    http://localhost:${WAHA_PORT}  (admin / codezap)
API:     http://localhost:${API_PORT}/health
Web:     http://localhost:5173

Se ainda não tens os modelos Ollama, corre:
  npm run ai:pull
(ou define OLLAMA_BASE_URL para uma instância externa)

EOF
