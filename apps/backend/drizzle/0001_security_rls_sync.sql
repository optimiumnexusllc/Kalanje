-- ════════════════════════════════════════════════════════════════════════
-- Kalanje — sécurité en profondeur et synchronisation hybride
--  1. Fonctions de contexte (tenant, rôle, utilisateur, nœud)
--  2. Renseignement automatique de school_id sur les tables enfants
--  3. Journal de changements (synchronisation local ↔ central)
--  4. Journal d'audit chaîné (SHA-256) et immuable
--  5. Row-Level Security : cloisonnement strict par établissement
--  6. Droits du rôle applicatif restreint (kalanje_app)
-- ════════════════════════════════════════════════════════════════════════

-- ─── 1. Contexte de session (positionné par l'API à chaque requête, SET LOCAL) ───
CREATE OR REPLACE FUNCTION app_tenants() RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT COALESCE(string_to_array(NULLIF(current_setting('app.tenant_ids', true), ''), ',')::uuid[], '{}'::uuid[])
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.role', true), '') = 'SUPER_ADMIN'
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_node_id() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.node_id', true), ''), 'central')
$$;--> statement-breakpoint

-- Établissements des enfants d'un parent (contourne la RLS de façon contrôlée, lecture seule)
CREATE OR REPLACE FUNCTION app_parent_schools(p_parent uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(array_agg(DISTINCT s.school_id), '{}'::uuid[])
  FROM guardianships g JOIN students s ON s.id = g.student_id
  WHERE g.parent_id = p_parent AND g.is_active
$$;--> statement-breakpoint

-- ─── 2. school_id dénormalisé, déduit de la ligne parente ───
-- Exécuté avec les droits de l'appelant : une référence vers un autre établissement donne NULL,
-- et la politique RLS refuse alors l'écriture.
CREATE OR REPLACE FUNCTION fill_school_id() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v uuid; ref text;
BEGIN
  IF NEW.school_id IS NOT NULL THEN RETURN NEW; END IF;
  ref := to_jsonb(NEW) ->> TG_ARGV[1];
  IF ref IS NULL THEN RETURN NEW; END IF;
  EXECUTE format('SELECT school_id FROM %I WHERE id = $1', TG_ARGV[0]) INTO v USING ref::uuid;
  NEW.school_id := v;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON class_subjects FOR EACH ROW EXECUTE FUNCTION fill_school_id('classes', 'class_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON guardianships FOR EACH ROW EXECUTE FUNCTION fill_school_id('students', 'student_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON assessments FOR EACH ROW EXECUTE FUNCTION fill_school_id('class_subjects', 'class_subject_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON grades FOR EACH ROW EXECUTE FUNCTION fill_school_id('assessments', 'assessment_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON report_comments FOR EACH ROW EXECUTE FUNCTION fill_school_id('students', 'student_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON homework FOR EACH ROW EXECUTE FUNCTION fill_school_id('class_subjects', 'class_subject_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON resources FOR EACH ROW EXECUTE FUNCTION fill_school_id('class_subjects', 'class_subject_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON timetable_slots FOR EACH ROW EXECUTE FUNCTION fill_school_id('classes', 'class_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION fill_school_id('conversations', 'conversation_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION fill_school_id('students', 'student_id');--> statement-breakpoint
CREATE TRIGGER trg_fill_school BEFORE INSERT ON announcement_reads FOR EACH ROW EXECUTE FUNCTION fill_school_id('announcements', 'announcement_id');--> statement-breakpoint

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;--> statement-breakpoint
CREATE TRIGGER trg_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();--> statement-breakpoint

-- ─── 3. Journal de changements pour la synchronisation ───
-- Colonnes « volatiles » propres à chaque nœud : leur seule modification n'est pas répliquée.
CREATE OR REPLACE FUNCTION sync_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; sid uuid;
  volatile text[] := ARRAY['updated_at', 'last_login_at', 'failed_logins', 'locked_until', 'dispatched_at'];
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - volatile) = (to_jsonb(OLD) - volatile) THEN RETURN NULL; END IF;
  r := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  sid := CASE WHEN TG_TABLE_NAME = 'schools' THEN (r ->> 'id')::uuid ELSE NULLIF(r ->> 'school_id', '')::uuid END;
  INSERT INTO sync_log (table_name, pk, op, school_id, row, changed_at, origin)
  VALUES (TG_TABLE_NAME, r ->> 'id', CASE WHEN TG_OP = 'DELETE' THEN 'D' ELSE 'U' END, sid,
          CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE r END, clock_timestamp(), app_node_id());
  RETURN NULL;
END $$;--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schools','users','academic_years','periods','classes','subjects','class_subjects','students',
    'guardianships','assessments','grades','report_comments','homework','resources','files','timetable_slots','attendance',
    'announcements','announcement_reads','conversations','messages','notifications','fee_items','payments','audit_logs']
  LOOP
    EXECUTE format('CREATE TRIGGER trg_sync AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_capture()', t);
    -- Reprise de l'existant : chaque ligne déjà présente devient un changement à répliquer
    EXECUTE format($q$INSERT INTO sync_log (table_name, pk, op, school_id, row, changed_at, origin)
      SELECT %L, x.id::text, 'U', %s, to_jsonb(x), now(), app_node_id() FROM %I x$q$,
      t, CASE WHEN t = 'schools' THEN 'x.id' ELSE 'x.school_id' END, t);
  END LOOP;
END $$;--> statement-breakpoint

-- ─── 4. Journal d'audit chaîné et immuable ───
CREATE OR REPLACE FUNCTION audit_hash(a audit_logs) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', COALESCE(a.prev_hash, ''), a.id::text, COALESCE(a.school_id::text, ''), COALESCE(a.user_id::text, ''), a.action, a.entity,
    COALESCE(a.entity_id, ''), COALESCE(a.before::text, ''), COALESCE(a.after::text, ''), COALESCE(a.ip, ''), to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8')), 'hex')
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev text;
BEGIN
  NEW.node_id := COALESCE(NEW.node_id, app_node_id());
  PERFORM pg_advisory_xact_lock(hashtext('audit:' || NEW.node_id));
  SELECT hash INTO prev FROM audit_logs WHERE node_id = NEW.node_id ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash := COALESCE(prev, 'GENESIS');
  NEW.hash := audit_hash(NEW);
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER trg_audit_chain BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_chain();--> statement-breakpoint

-- Vérifie la chaîne d'un nœud : renvoie le nombre d'entrées contrôlées et la première entrée altérée (NULL si intacte)
CREATE OR REPLACE FUNCTION audit_verify(p_node text) RETURNS TABLE (checked bigint, broken_seq bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r audit_logs; expected_prev text := 'GENESIS'; n bigint := 0;
BEGIN
  FOR r IN SELECT * FROM audit_logs WHERE node_id = p_node ORDER BY seq LOOP
    n := n + 1;
    IF r.prev_hash IS DISTINCT FROM expected_prev OR r.hash IS DISTINCT FROM audit_hash(r) THEN
      checked := n; broken_seq := r.seq; RETURN NEXT; RETURN;
    END IF;
    expected_prev := r.hash;
  END LOOP;
  checked := n; broken_seq := NULL; RETURN NEXT;
END $$;--> statement-breakpoint

-- ─── 5. Row-Level Security ───
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years','periods','classes','subjects','class_subjects','students','guardianships',
    'assessments','grades','report_comments','homework','resources','files','timetable_slots','attendance','announcements',
    'announcement_reads','conversations','messages','fee_items','payments','sync_nodes','sync_conflicts']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()))', t);
  END LOOP;
END $$;--> statement-breakpoint

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE schools FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY school_read ON schools FOR SELECT USING (app_bypass() OR id = ANY (app_tenants()));--> statement-breakpoint
CREATE POLICY school_admin_update ON schools FOR UPDATE USING (app_bypass() OR id = ANY (app_tenants())) WITH CHECK (app_bypass() OR id = ANY (app_tenants()));--> statement-breakpoint
CREATE POLICY school_create ON schools FOR INSERT WITH CHECK (app_bypass());--> statement-breakpoint

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY notif_access ON notifications
  USING (app_bypass() OR user_id = app_user_id() OR school_id = ANY (app_tenants()))
  WITH CHECK (app_bypass() OR user_id = app_user_id() OR school_id = ANY (app_tenants()));--> statement-breakpoint

-- Audit : lecture cloisonnée, insertion libre, ni modification ni suppression possibles
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY audit_read ON audit_logs FOR SELECT USING (app_bypass() OR school_id = ANY (app_tenants()));--> statement-breakpoint
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (true);--> statement-breakpoint

-- ─── 6. Rôle applicatif restreint (créé par l'installateur ; voir infra/db/init) ───
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kalanje_app') THEN
    GRANT USAGE ON SCHEMA public TO kalanje_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kalanje_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO kalanje_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM kalanje_app;
    REVOKE ALL ON sync_log, sync_state FROM kalanje_app;
    REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM kalanje_app;
    GRANT EXECUTE ON FUNCTION app_parent_schools(uuid) TO kalanje_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kalanje_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO kalanje_app;
  END IF;
END $$;
