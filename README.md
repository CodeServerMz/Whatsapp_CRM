# CodeZapCRM

CRM multi-tenant para WhatsApp com agentes de IA. Recebe mensagens via [WAHA](https://waha.devlike.pro/), gera respostas com Ollama (ou modo rascunho para aprovação humana) e usa RAG com pgvector sobre a base de conhecimento de cada agente.

## Arquitetura

```
apps/
  api/      Fastify + Drizzle: autenticação, REST, webhooks WAHA, SSE
  worker/   BullMQ: pipeline inbound (IA/RAG/playbooks), outbound WAHA, indexação
  web/      React + Vite + Tailwind: inbox, contactos, agentes, conhecimento, playbooks
packages/
  database/ Schema Drizzle, migrações e seed
  shared/   Constantes, tipos e schemas Zod partilhados
  ai/       Cliente Ollama, prompts, RAG e chunking
  waha/     Cliente HTTP WAHA + verificação HMAC dos webhooks
```

Fluxo de uma mensagem recebida:

1. WAHA envia `POST /webhooks/waha` para a API.
2. A API valida o HMAC, deduplica por `eventId` e guarda contacto/conversa/mensagem.
3. A mensagem é guardada e enfileirada na fila `inbound-message` com uma pequena janela de espera (`INBOUND_DEBOUNCE_MS`).
4. O worker agrupa todas as mensagens ainda por tratar da mesma conversa e processa-as como um único turno; se nenhum playbook tratar, gera **uma** resposta com RAG + histórico.
5. Conforme o modo do agente, a resposta fica como `draft` (aprovação humana) ou `queued` e é enviada pela WAHA.
6. Eventos em tempo real são publicados no canal Redis `codezap:events` e consumidos pela UI via SSE.

Em falhas transitórias, o pipeline usa leases (`INBOUND_LEASE_SECONDS` / `OUTBOUND_LEASE_SECONDS`): as mensagens só são marcadas como processadas após sucesso, os leases órfãos de um worker que morreu são recuperados, e os envios falhados são repetidos pelo BullMQ com backoff. Isto evita mensagens "perdidas" silenciosamente.

O worker também corre limpeza periódica (`MAINTENANCE_INTERVAL_MINUTES`): remove `webhook_events` antigos, `refresh_tokens` expirados/revogados e `audit_logs` com mais de `AUDIT_LOG_RETENTION_DAYS`, para a base de dados não crescer indefinidamente. Os refresh tokens são de uso único e rodam a cada renovação; reutilizar um token já rodado revoga todas as sessões do utilizador (deteção de roubo).

As ações de escrita autenticadas ficam registadas em `audit_logs` (método, rota, entidade e utilizador), além de `auth.login`/`auth.register`. O endpoint `/health` devolve **503** quando a base de dados está indisponível (Ollama/WAHA continuam a ser reportados como informativos).

Quando o cliente envia várias mensagens seguidas (ex.: "Olá", "Queria saber", "os preços"), elas são juntadas numa só entrada para a IA. Isto evita respostas repetidas, respostas fora de ordem e mensagens que ficavam sem tratamento. Define `INBOUND_DEBOUNCE_MS=0` para desativar o agrupamento.

## Requisitos

- Node.js 20+ (testado com Node 26)
- Docker + Docker Compose
- PostgreSQL com a extensão `pgvector` (a imagem do compose já inclui)
- Redis
- WAHA
- Ollama acessível (local ou remoto) para geração de respostas e embeddings

## Arranque rápido

```bash
# 1. Configuração
cp .env.example .env
# edita .env (JWT_SECRET, WAHA, Ollama, portas)

# 2. Setup completo: dependências, infra, migrações e seed
npm run setup

# 3. Modelos Ollama (primeira vez; ~1,3 GB no total)
npm run ai:pull

# 4. Serviços (terminais separados)
npm run dev:api
npm run dev:worker
npm run dev:web
```

Ou `npm run setup` seguido de `npm run dev` (Turbo corre os três em paralelo).

O projeto usa por omissão `qwen2.5:1.5b-instruct` (~990 MB) para conversação e `nomic-embed-text` (~270 MB) para embeddings. Ambos correm em CPU. O modelo `qwen2.5:0.5b-instruct` (~380 MB) continua disponível como alternativa mais leve, mas tende a copiar as mensagens do cliente e a responder pior.

### Ollama nativo (recomendado sem GPU)

Evita a imagem Docker do Ollama (~3,2 GB). Instala o binário em `~/.local/ollama`:

```bash
mkdir -p ~/.local/ollama
curl -L -C - --retry 10 --retry-all-errors \
  -o /tmp/ollama.tar.zst \
  https://github.com/ollama/ollama/releases/download/v0.40.21/ollama-linux-amd64.tar.zst
tar --zstd -xf /tmp/ollama.tar.zst -C ~/.local/ollama

# arrancar o servidor (fica em http://localhost:11434)
~/.local/ollama/bin/ollama serve

# noutro terminal
npm run ai:pull
```

Opcional: adiciona `~/.local/ollama/bin` ao `PATH` para poderes usar `ollama` diretamente.

### Ollama em Docker (alternativo)

O serviço existe no compose, mas atrás do perfil `docker-ollama` para não arrancar por omissão:

```bash
docker compose -f infrastructure/docker/docker-compose.dev.yml --env-file .env \
  --profile docker-ollama up -d ollama
npm run ai:pull
```

`npm run ai:pull` deteta automaticamente o Ollama nativo ou o container. Se usares uma instância externa, aponta `OLLAMA_BASE_URL` para essa instância e não precisas de correr `ai:pull` localmente.

Credenciais demo criadas pelo seed:

| Utilizador | Email | Password |
|---|---|---|
| Owner | `admin@codezap.local` | `admin123` |
| Agente | `agente@codezap.local` | `agent123` |

> **Muda estas credenciais e o `JWT_SECRET` antes de qualquer ambiente real.**

## Variáveis de ambiente

O ficheiro `.env` da raiz é a fonte de configuração para API, worker e Vite (via `envDir`). Principais grupos:

| Variável | Descrição |
|---|---|
| `API_PORT` | Porta da API (default `3333`) |
| `VITE_API_URL` | URL da API usada pelo frontend |
| `DATABASE_URL` | Ligação PostgreSQL (com pgvector) |
| `REDIS_URL` | Ligação Redis (filas + SSE) |
| `JWT_SECRET` / `JWT_ACCESS_TTL` / `JWT_REFRESH_TTL` | Autenticação |
| `WAHA_PORT` | Porta publicada pela compose para a WAHA |
| `WAHA_BASE_URL` | URL que a API/worker usam para falar com a WAHA |
| `WAHA_API_KEY` | Chave da API WAHA |
| `WAHA_WEBHOOK_SECRET` | Segredo HMAC dos webhooks |
| `WAHA_WEBHOOK_URL` | URL que o container WAHA usa para chegar à API |
| `OLLAMA_BASE_URL` | Instância Ollama |
| `OLLAMA_CHAT_MODEL` | Modelo de conversação |
| `OLLAMA_EMBED_MODEL` | Modelo de embeddings |
| `RAG_TOP_K` / `RAG_MIN_SCORE` | Parâmetros de recuperação |
| `AI_MAX_HISTORY` | Mensagens de histórico enviadas ao modelo |
| `INBOUND_DEBOUNCE_MS` | Janela (ms) para agrupar mensagens seguidas do mesmo cliente (default `4000`; `0` desativa) |
| `INBOUND_BATCH_MAX` | Máximo de mensagens agrupadas por resposta (default `20`) |
| `INBOUND_LEASE_SECONDS` | Lease de processamento inbound (default `300`); permite recuperar mensagens de um worker que morreu |
| `OUTBOUND_LEASE_SECONDS` | Lease de envio outbound (default `120`) |
| `WEBHOOK_EVENT_RETENTION_DAYS` | Dias de retenção de webhooks processados (default `14`; falhados ficam o triplo) |
| `REFRESH_TOKEN_RETENTION_DAYS` | Dias após os quais refresh tokens expirados/revogados são apagados (default `7`) |
| `AUDIT_LOG_RETENTION_DAYS` | Dias de retenção dos registos de auditoria (default `90`) |
| `MAINTENANCE_INTERVAL_MINUTES` | Intervalo entre limpezas automáticas do worker (default `360`) |

A dimensão do vetor está fixa em `768` no schema (`vector(768)`). Se mudares para um modelo de embeddings com outra dimensão, é preciso migração.

## Scripts

| Comando | O que faz |
|---|---|
| `npm run setup` | Instala tudo, sobe Docker, aplica migrações e seed |
| `npm run dev` | API + worker + web em paralelo (Turbo) |
| `npm run dev:api` / `dev:worker` / `dev:web` | Arranca cada serviço |
| `npm run typecheck` | TypeScript `strict` em todos os packages |
| `npm run lint` | ESLint em todos os packages (falha com warnings) |
| `npm test` | Testes unitários (Node test runner + tsx) |
| `npm run db:generate` | Gera migração a partir do schema Drizzle |
| `npm run db:migrate` | Aplica migrações |
| `npm run db:seed` | Cria tenant e dados demo |
| `npm run db:studio` | Drizzle Studio |
| `npm run ai:pull` | Descarrega os modelos de chat e embeddings no Ollama local |
| `npm run infra:up` / `infra:down` / `infra:logs` | Docker Compose da infra |

## WAHA

1. Sobe a stack: `npm run infra:up`.
2. Abre o dashboard da WAHA (`http://localhost:${WAHA_PORT}`).
3. Na aplicação, em **Definições → WhatsApp**, cria uma sessão e liga-a por QR code ou pairing code.
4. Confirma que o webhook aponta para a API, por exemplo:
   `http://host.docker.internal:${API_PORT}/webhooks/waha`
5. Define `WAHA_WEBHOOK_SECRET` e garante que a WAHA assina os eventos com o mesmo segredo.

Eventos tratados: `session.status`, `message`, `message.any`, `message.ack`.

### Histórico de mensagens

Por omissão, a WAHA (motor NOWEB) não guarda chats/mensagens. O CodeZapCRM ativa
o `store` do NOWEB ao **criar** a sessão (antes do QR) e importa o histórico
automaticamente quando a sessão fica `WORKING`:

- na criação da sessão podes escolher `syncHistory` (default `true`) e
  `fullSync` (`false` ≈ 3 meses, `true` ≈ 1 ano);
- `WAHA_HISTORY_SYNC=false` desativa a importação automática;
- limites configuráveis: `WAHA_HISTORY_CHATS_LIMIT` (200) e
  `WAHA_HISTORY_MESSAGES_PER_CHAT` (200);
- mensagens importadas ficam com `processed_at` preenchido, para a IA/playbook
  **não** responderem a conversas antigas;
- a importação é idempotente (dedupe por `waha_message_id`).

Importação manual (owner/admin), útil para reimportar ou para sessões antigas
criadas já com o store ativo:

```http
POST /waha/sessions/{id}/sync-history
{ "chatsLimit": 200, "messagesPerChat": 200 }
```

> O `store` tem de estar ativo na criação da sessão. Se a sessão foi criada
> antes desta funcionalidade, é preciso recriá-la/religar para que a WAHA passe
> a guardar o histórico.

### Recuperação de webhooks

Os eventos ficam em `webhook_events`. Só são marcados como processados (`processed_at`) após sucesso. Se um evento falhar:

- a WAHA pode reenviar o mesmo `eventId` e o evento é reprocessado;
- `POST /webhooks/replay` (owner/admin) reprocessa eventos com `error` do tenant;
- mensagens inbound guardadas mas ainda não processadas são reenfileiradas.

### Aprender com o histórico

Depois de importar conversas, é possível extrair pares **pergunta do cliente →
resposta dada por um humano** e transformá-los em FAQs:

1. Em **Base de conhecimento → Aprendido do histórico**, clica em
   **Aprender do histórico**.
2. O worker analisa as conversas (fora grupos e mensagens do bot), agrupa cada
   pergunta com a resposta humana seguinte (até 6 horas) e cria sugestões
   **pendentes**.
3. Revê cada sugestão: podes **editar**, **aprovar** ou **rejeitar**. Só as
   aprovadas são indexadas e passam a ser usadas pelo RAG.

As sugestões ficam na base **Aprendido do Histórico**, criada e associada ao
agente automaticamente. Endpoints usados:

```http
POST  /knowledge/learn-from-history   { "maxPairs": 200 }
PATCH /knowledge/faqs/{id}            { "status": "active" }
POST  /knowledge/faqs/bulk-status      { "status": "active" }
GET   /knowledge/faqs?status=pending
```

Regras de extração:

- só respostas de **humanos** (`author = agent`) contam — as do bot ficam de
  fora para evitar que a IA aprenda com as próprias respostas;
- perguntas repetidas são deduplicadas e as já existentes são ignoradas;
- saudações, respostas curtas, fragmentos de conversa e contra-perguntas são
  descartados;
- a extração é heurística. Com o modelo `0.5B`, revê sempre antes de aprovar.

## Modelo de dados (resumo)

- `tenants`, `users`, `refresh_tokens`
- `whatsapp_sessions`, `contacts`, `conversations`, `messages`
- `agents`, `agent_versions`, `agent_knowledge_bases`, `agent_playbooks`
- `knowledge_bases`, `knowledge_documents`, `knowledge_chunks`, `faqs`
- `playbooks`, `playbook_runs`, `feedback`, `learning_examples`
- `webhook_events`, `audit_logs`

Todo o acesso a dados de negócio é filtrado por `tenant_id`.

## Segurança

- Access token JWT curto + refresh token rotativo em cookie `httpOnly`.
- Webhooks WAHA validados por HMAC SHA-512.
- Gestão de utilizadores limitada a `owner`/`admin`; apenas `owner` gere outros owners e o último owner ativo não pode ser removido.
- Criar/editar/apagar sessões WAHA e iniciar/parar/logout exigem `owner` ou `admin`.
- Atribuição de conversas valida que o utilizador pertence ao mesmo tenant.
- As respostas da IA podem exigir aprovação humana conforme o modo do agente (`approve` vs `auto`).

## Desenvolvimento

```bash
npm run typecheck   # antes de commitar
npm run lint        # ESLint (falha com warnings)
npm test            # testes unitários
```

- CI em `.github/workflows/ci.yml` corre typecheck, lint e testes em cada push/PR.

- Schema em `packages/database/src/schema.ts`; alterações exigem `npm run db:generate` e revisão do SQL gerado.
- O worker corre com `tsx` (sem build); a API também.
- O frontend consome `VITE_API_URL` do `.env` da raiz.

## Resolução de problemas

| Sintoma | Verificação |
|---|---|
| `health.checks.ollama = false` | Confirma `OLLAMA_BASE_URL` e se o `ollama serve` está a correr (`~/.local/ollama/bin/ollama list`) |
| Modelo em falta (`model not found`) | Corre `npm run ai:pull` ou `ollama pull qwen2.5:1.5b-instruct` |
| Respostas muito lentas | Usa `qwen2.5:0.5b-instruct` no agente, reduz `OLLAMA_NUM_CTX` ou usa um Ollama numa máquina com mais recursos |
| Mensagens não chegam | Logs da WAHA, `WAHA_WEBHOOK_URL`, `docker compose logs` e `webhook_events.error` |
| Webhook devolve 401 | `WAHA_WEBHOOK_SECRET` diferente entre API e WAHA |
| Filas paradas | Redis acessível em `REDIS_URL` e worker em execução |
| Erro `type "vector" does not exist` | Extensão pgvector não criada; corre `npm run db:migrate` |
| QR não aparece | Sessão WAHA em `SCAN_QR_CODE` e `WAHA_BASE_URL` correto |
| Migração não gera | `drizzle-orm` tem de estar resolvível a partir da raiz (já incluído nas devDependencies) |

## Limitações conhecidas

- Transcrição de áudio e OCR de imagens não estão implementados; mensagens multimédia sem texto usam um aviso genérico.
- A auditoria regista método/rota/entidade/utilizador de cada mutação autenticada; não guarda o corpo dos pedidos (para não armazenar dados sensíveis).
- A limpeza periódica corre em cada réplica do worker. Os deletes são idempotentes, mas um lock distribuído evitaria trabalho duplicado em muitos replicas.
- O `/health` considera a base de dados crítica; Ollama e WAHA são reportados mas não fazem o endpoint falhar.
