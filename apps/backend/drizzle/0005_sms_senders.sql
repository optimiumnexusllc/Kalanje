-- Registre des noms d'expéditeur SMS (Sender ID) : demande, soumission au fournisseur, décision
CREATE TABLE IF NOT EXISTS "sms_senders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid REFERENCES "schools"("id") ON DELETE cascade,
	"sender" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"provider" text,
	"provider_ref" text,
	"reason" text,
	"requested_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"decided_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_senders_status_chk" CHECK ("status" IN ('PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED', 'REVOKED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sms_senders_unique" ON "sms_senders" ("school_id", lower("sender")) NULLS NOT DISTINCT;
--> statement-breakpoint
ALTER TABLE "sms_senders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sms_senders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Un établissement voit et demande ses expéditeurs ; seul le super-administrateur décide (contrôlé aussi par l'API)
CREATE POLICY tenant_isolation ON "sms_senders" USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()));
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kalanje_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "sms_senders" TO kalanje_app;
  END IF;
END $$;
