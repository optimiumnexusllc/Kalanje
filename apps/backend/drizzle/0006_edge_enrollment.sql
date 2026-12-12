-- Enrôlement des instances locales par code à usage unique (échangé par l'installateur contre la configuration)
ALTER TABLE "sync_nodes" ADD COLUMN IF NOT EXISTS "enroll_code_hash" text;
--> statement-breakpoint
ALTER TABLE "sync_nodes" ADD COLUMN IF NOT EXISTS "enroll_expires_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "sync_nodes" ADD COLUMN IF NOT EXISTS "enrolled_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sync_nodes_enroll_code" ON "sync_nodes" ("enroll_code_hash") WHERE "enroll_code_hash" IS NOT NULL;
