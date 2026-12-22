-- Normaliza conversas duplicadas antes de impor a unicidade
-- (tenant_id, contact_id, session_id). Mantém a conversa mais antiga e move
-- todas as referências para ela, evitando perda de histórico.
WITH ranked AS (
	SELECT id,
	       first_value(id) OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS keep_id,
	       row_number() OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS rn
	FROM conversations
)
UPDATE messages m
SET conversation_id = ranked.keep_id
FROM ranked
WHERE m.conversation_id = ranked.id
  AND ranked.rn > 1;--> statement-breakpoint
WITH ranked AS (
	SELECT id,
	       row_number() OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS rn,
	       first_value(id) OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS keep_id
	FROM conversations
)
UPDATE faqs f
SET conversation_id = ranked.keep_id
FROM ranked
WHERE f.conversation_id = ranked.id
  AND ranked.rn > 1;--> statement-breakpoint
WITH ranked AS (
	SELECT id,
	       row_number() OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS rn,
	       first_value(id) OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS keep_id
	FROM conversations
)
UPDATE playbook_runs p
SET conversation_id = ranked.keep_id
FROM ranked
WHERE p.conversation_id = ranked.id
  AND ranked.rn > 1;--> statement-breakpoint
WITH ranked AS (
	SELECT id,
	       row_number() OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS rn,
	       first_value(id) OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS keep_id
	FROM conversations
)
UPDATE feedback fb
SET conversation_id = ranked.keep_id
FROM ranked
WHERE fb.conversation_id = ranked.id
  AND ranked.rn > 1;--> statement-breakpoint
WITH ranked AS (
	SELECT id,
	       row_number() OVER (
	         PARTITION BY tenant_id, contact_id, session_id
	         ORDER BY created_at ASC NULLS LAST, id ASC
	       ) AS rn
	FROM conversations
)
DELETE FROM conversations c
USING ranked
WHERE c.id = ranked.id
  AND ranked.rn > 1;--> statement-breakpoint
DROP INDEX "messages_waha_id_uq";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "processing_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_tenant_contact_session_uq" ON "conversations" USING btree ("tenant_id","contact_id","session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_tenant_waha_id_uq" ON "messages" USING btree ("tenant_id","waha_message_id");--> statement-breakpoint
CREATE INDEX "messages_processing_idx" ON "messages" USING btree ("direction","processing_at");
