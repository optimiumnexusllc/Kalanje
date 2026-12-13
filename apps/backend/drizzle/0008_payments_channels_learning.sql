-- ════════ Paiement en ligne (mobile money) ════════
CREATE TABLE IF NOT EXISTS "payment_gateways" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"connector" text NOT NULL,
	"label" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"mode" text DEFAULT 'sandbox' NOT NULL,
	"credentials_enc" text,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"webhook_secret" text NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_message" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_gateways_mode_chk" CHECK ("mode" IN ('sandbox', 'live'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "online_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE cascade,
	"fee_item_id" uuid REFERENCES "fee_items"("id") ON DELETE set null,
	"payer_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"gateway_id" uuid REFERENCES "payment_gateways"("id") ON DELETE set null,
	"method" text NOT NULL,
	"connector" text NOT NULL,
	"reference" text NOT NULL UNIQUE,
	"amount" integer NOT NULL,
	"fees" integer DEFAULT 0 NOT NULL,
	"total" integer NOT NULL,
	"currency" text DEFAULT 'XOF' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"provider_ref" text,
	"checkout_url" text,
	"payer_phone" text,
	"payment_id" uuid REFERENCES "payments"("id") ON DELETE set null,
	"failure_reason" text,
	"provider_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "online_payments_status_chk" CHECK ("status" IN ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELLED')),
	CONSTRAINT "online_payments_amount_chk" CHECK ("amount" > 0 AND "total" >= "amount")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "online_payments_pending_idx" ON "online_payments" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "online_payments_student_idx" ON "online_payments" ("student_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid REFERENCES "schools"("id") ON DELETE cascade,
	"online_payment_id" uuid REFERENCES "online_payments"("id") ON DELETE cascade,
	"gateway_id" uuid REFERENCES "payment_gateways"("id") ON DELETE set null,
	"kind" text NOT NULL,
	"signature_ok" boolean,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_events_payment_idx" ON "payment_events" ("online_payment_id", "created_at");
--> statement-breakpoint
-- ════════ Canaux de communication ════════
CREATE TABLE IF NOT EXISTS "channel_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid REFERENCES "schools"("id") ON DELETE cascade,
	"channel" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"node_id" text,
	"config_enc" text,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_message" text,
	"updated_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_configs_channel_chk" CHECK ("channel" IN ('SMS_HTTP', 'SMS_MODEM', 'SMS_ANDROID', 'WHATSAPP', 'TELEGRAM', 'SIGNAL', 'EMAIL'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_configs_unique" ON "channel_configs" ("school_id", "channel", "node_id") NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"channel" text NOT NULL,
	"address" text,
	"link_code" text,
	"link_expires_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_channels_channel_chk" CHECK ("channel" IN ('WHATSAPP', 'TELEGRAM', 'SIGNAL'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_channels_unique" ON "user_channels" ("user_id", "channel");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_channels_code" ON "user_channels" ("link_code") WHERE "link_code" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "message_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid REFERENCES "schools"("id") ON DELETE cascade,
	"notification_id" uuid REFERENCES "notifications"("id") ON DELETE cascade,
	"user_id" uuid REFERENCES "users"("id") ON DELETE cascade,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"node_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_deliveries_school_idx" ON "message_deliveries" ("school_id", "created_at");
--> statement-breakpoint
-- Notification déjà relayée par une instance locale pendant une coupure (synchronisé : le central ne la renvoie pas)
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "relayed_by" text;
--> statement-breakpoint
-- ════════ Espace élève ════════
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "student_id" uuid REFERENCES "students"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_student_unique" ON "users" ("student_id") WHERE "student_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_unique" ON "users" (lower("username")) WHERE "username" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"class_subject_id" uuid NOT NULL REFERENCES "class_subjects"("id") ON DELETE cascade,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"color" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"publish_at" timestamp with time zone,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courses_status_chk" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "course_lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"course_id" uuid NOT NULL REFERENCES "courses"("id") ON DELETE cascade,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"video_url" text,
	"duration_min" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quizzes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"class_subject_id" uuid NOT NULL REFERENCES "class_subjects"("id") ON DELETE cascade,
	"course_id" uuid REFERENCES "courses"("id") ON DELETE set null,
	"lesson_id" uuid REFERENCES "course_lessons"("id") ON DELETE set null,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'PRACTICE' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quizzes_kind_chk" CHECK ("kind" IN ('PRACTICE', 'ASSESSED', 'SELF_EVAL')),
	CONSTRAINT "quizzes_status_chk" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'CLOSED'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quiz_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"quiz_id" uuid NOT NULL REFERENCES "quizzes"("id") ON DELETE cascade,
	"position" integer DEFAULT 0 NOT NULL,
	"type" text NOT NULL,
	"prompt" text NOT NULL,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answer" jsonb NOT NULL,
	"points" real DEFAULT 1 NOT NULL,
	"explanation" text DEFAULT '' NOT NULL,
	"competency" text,
	CONSTRAINT "quiz_questions_type_chk" CHECK ("type" IN ('SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'NUMERIC', 'SHORT_TEXT'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quiz_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"quiz_id" uuid NOT NULL REFERENCES "quizzes"("id") ON DELETE cascade,
	"student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE cascade,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"score" real,
	"max_score" real,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"question_order" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quiz_attempts_student_idx" ON "quiz_attempts" ("student_id", "quiz_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lesson_progress" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"lesson_id" uuid NOT NULL REFERENCES "course_lessons"("id") ON DELETE cascade,
	"student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE cascade,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lesson_progress_unique" ON "lesson_progress" ("lesson_id", "student_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "self_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid,
	"student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE cascade,
	"class_subject_id" uuid NOT NULL REFERENCES "class_subjects"("id") ON DELETE cascade,
	"competency" text NOT NULL,
	"level" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "self_assessments_level_chk" CHECK ("level" BETWEEN 1 AND 4)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "self_assessments_student_idx" ON "self_assessments" ("student_id", "class_subject_id", "created_at");
--> statement-breakpoint
-- school_id dénormalisé automatiquement (cloisonnement RLS + synchronisation)
CREATE OR REPLACE FUNCTION fill_school_id_learning() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.school_id IS NULL THEN
    IF TG_TABLE_NAME IN ('courses', 'quizzes', 'self_assessments') THEN
      SELECT c.school_id INTO NEW.school_id FROM class_subjects cs JOIN classes c ON c.id = cs.class_id WHERE cs.id = NEW.class_subject_id;
    ELSIF TG_TABLE_NAME = 'course_lessons' THEN
      SELECT school_id INTO NEW.school_id FROM courses WHERE id = NEW.course_id;
    ELSIF TG_TABLE_NAME = 'quiz_questions' THEN
      SELECT school_id INTO NEW.school_id FROM quizzes WHERE id = NEW.quiz_id;
    ELSIF TG_TABLE_NAME IN ('quiz_attempts', 'lesson_progress') THEN
      SELECT school_id INTO NEW.school_id FROM students WHERE id = NEW.student_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['courses', 'course_lessons', 'quizzes', 'quiz_questions', 'quiz_attempts', 'lesson_progress', 'self_assessments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_fill_school ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_fill_school BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION fill_school_id_learning()', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- ════════ Cloisonnement (RLS), synchronisation, droits ════════
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_gateways', 'online_payments', 'payment_events', 'message_deliveries',
    'courses', 'course_lessons', 'quizzes', 'quiz_questions', 'quiz_attempts', 'lesson_progress', 'self_assessments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()))', t);
  END LOOP;
  -- Canaux : configuration de la plateforme (school_id nul) réservée au super-administrateur
  ALTER TABLE channel_configs ENABLE ROW LEVEL SECURITY;
  ALTER TABLE channel_configs FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON channel_configs;
  CREATE POLICY tenant_isolation ON channel_configs USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()));
  -- Liaisons de messageries : chaque utilisateur ne voit que les siennes
  ALTER TABLE user_channels ENABLE ROW LEVEL SECURITY;
  ALTER TABLE user_channels FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS own_channels ON user_channels;
  CREATE POLICY own_channels ON user_channels USING (app_bypass() OR user_id = app_user_id()) WITH CHECK (app_bypass() OR user_id = app_user_id());
  FOREACH t IN ARRAY ARRAY['courses', 'course_lessons', 'quizzes', 'quiz_questions', 'quiz_attempts', 'lesson_progress', 'self_assessments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_sync ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_sync AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_capture()', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kalanje_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON payment_gateways, online_payments, channel_configs, user_channels,
      courses, course_lessons, quizzes, quiz_questions, quiz_attempts, lesson_progress, self_assessments TO kalanje_app;
    GRANT SELECT, INSERT ON payment_events, message_deliveries TO kalanje_app;
  END IF;
END $$;
