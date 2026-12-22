ALTER TABLE "agents" ALTER COLUMN "model" SET DEFAULT 'qwen2.5:1.5b-instruct';--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "processed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "knowledge_chunks_embedding_idx" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);