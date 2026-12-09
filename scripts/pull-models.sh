#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

CHAT_MODEL="${OLLAMA_CHAT_MODEL:-qwen2.5:1.5b-instruct}"
EMBED_MODEL="${OLLAMA_EMBED_MODEL:-nomic-embed-text}"
CONTAINER="${OLLAMA_CONTAINER:-codezap-ollama}"

# Prefere o Ollama nativo (PATH ou instalação em ~/.local/ollama); se não
# existir, usa o container Docker (perfil "docker-ollama").
if command -v ollama >/dev/null 2>&1; then
  OLLAMA_CMD=(ollama)
elif [ -x "$HOME/.local/ollama/bin/ollama" ]; then
  OLLAMA_CMD=("$HOME/.local/ollama/bin/ollama")
elif docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  OLLAMA_CMD=(docker exec "$CONTAINER" ollama)
else
  echo "✗ Ollama não encontrado."
  echo "  Instala o binário nativo em ~/.local/ollama ou sobe o container:"
  echo "  docker compose --profile docker-ollama up -d ollama"
  exit 1
fi

echo "→ A descarregar modelo de embeddings: $EMBED_MODEL"
"${OLLAMA_CMD[@]}" pull "$EMBED_MODEL"

echo "→ A descarregar modelo de chat: $CHAT_MODEL"
"${OLLAMA_CMD[@]}" pull "$CHAT_MODEL"

echo "✓ Modelos disponíveis:"
"${OLLAMA_CMD[@]}" list
