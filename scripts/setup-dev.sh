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

echo "==> A gerar migrações Drizzle"
npm run db:generate

echo "==> A aplicar migrações"
npm run db:migrate

echo "==> A popular dados de demonstração"
npm run db:seed

cat <<'EOF'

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

WAHA:    http://localhost:3000  (admin / codezap)
API:     http://localhost:3333/health
Web:     http://localhost:5173

Lembra-te de configurar OLLAMA_BASE_URL para a tua instância Ollama
(esta máquina não tem RAM suficiente para correr modelos localmente).
EOF
