ALTER TABLE "faqs" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "faqs" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "faqs" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "faqs" ADD COLUMN "source_message_id" uuid;--> statement-breakpoint
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_source_message_id_messages_id_fk" FOREIGN KEY ("source_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "faqs_tenant_status_idx" ON "faqs" USING btree ("tenant_id","status");