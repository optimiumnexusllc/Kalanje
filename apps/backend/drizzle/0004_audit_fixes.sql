-- Consentement du parent avant le rattachement d'un compte existant à un nouvel établissement
CREATE TABLE IF NOT EXISTS "parent_link_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"parent_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"requested_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "parent_link_consents_parent_idx" ON "parent_link_consents" ("parent_id", "school_id");
--> statement-breakpoint
ALTER TABLE "parent_link_consents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "parent_link_consents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "parent_link_consents" USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()));
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kalanje_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "parent_link_consents" TO kalanje_app;
  END IF;
END $$;
--> statement-breakpoint
-- Une seule appréciation par élève, période et matière (NULL = appréciation générale)
DELETE FROM "report_comments" r USING "report_comments" o
  WHERE r.student_id = o.student_id AND r.period_id = o.period_id
    AND r.class_subject_id IS NOT DISTINCT FROM o.class_subject_id AND r.ctid < o.ctid;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "report_comments_unique" ON "report_comments" ("student_id", "period_id", "class_subject_id") NULLS NOT DISTINCT;
