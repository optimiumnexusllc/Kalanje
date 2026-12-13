-- Audit OWASP (décembre 2026)
-- 1. Références entre établissements : les contrôles de clés étrangères de PostgreSQL ignorent la Row-Level
--    Security. Sans garde, une école pouvait rattacher à ses classes l'enseignant, la matière, l'année ou l'élève
--    d'une autre école (en connaissant son identifiant). Chaque référence saisie par un utilisateur doit désormais
--    viser une ligne du MÊME établissement. Les parents (comptes partagés entre écoles) ne sont pas concernés.
--    Ne s'exécute pas pendant l'application des changements synchronisés (session_replication_role = replica).
CREATE OR REPLACE FUNCTION assert_same_school() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  i int := 0;
  col text; ref text; val text; old_val text; ref_school uuid; found_row boolean;
  new_school uuid := (to_jsonb(NEW) ->> 'school_id')::uuid;
BEGIN
  WHILE i < TG_NARGS LOOP
    col := TG_ARGV[i]; ref := TG_ARGV[i + 1]; i := i + 2;
    val := to_jsonb(NEW) ->> col;
    IF val IS NULL THEN CONTINUE; END IF;
    IF TG_OP = 'UPDATE' THEN
      old_val := to_jsonb(OLD) ->> col;
      IF old_val IS NOT DISTINCT FROM val AND (to_jsonb(OLD) ->> 'school_id') IS NOT DISTINCT FROM (to_jsonb(NEW) ->> 'school_id') THEN CONTINUE; END IF;
    END IF;
    EXECUTE format('SELECT school_id, true FROM %I WHERE id = $1', ref) INTO ref_school, found_row USING val::uuid;
    IF found_row IS NOT TRUE OR ref_school IS DISTINCT FROM new_school THEN
      RAISE EXCEPTION 'Référence vers un autre établissement refusée (%.% → %)', TG_TABLE_NAME, col, ref
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;--> statement-breakpoint

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('academic_years', NULL),
    ('periods',          ARRAY['year_id','academic_years']),
    ('classes',          ARRAY['year_id','academic_years','main_teacher_id','users']),
    ('class_subjects',   ARRAY['class_id','classes','subject_id','subjects','teacher_id','users']),
    ('students',         ARRAY['class_id','classes']),
    ('guardianships',    ARRAY['student_id','students']),
    ('assessments',      ARRAY['class_subject_id','class_subjects','period_id','periods']),
    ('grades',           ARRAY['assessment_id','assessments','student_id','students']),
    ('report_comments',  ARRAY['student_id','students','class_subject_id','class_subjects','period_id','periods']),
    ('homework',         ARRAY['class_subject_id','class_subjects']),
    ('resources',        ARRAY['class_subject_id','class_subjects']),
    ('timetable_slots',  ARRAY['class_id','classes','class_subject_id','class_subjects']),
    ('attendance',       ARRAY['student_id','students','class_id','classes']),
    ('conversations',    ARRAY['student_id','students','staff_id','users']),
    ('fee_items',        ARRAY['class_id','classes','year_id','academic_years']),
    ('payments',         ARRAY['student_id','students','fee_item_id','fee_items']),
    ('online_payments',  ARRAY['student_id','students','fee_item_id','fee_items','gateway_id','payment_gateways']),
    ('courses',          ARRAY['class_subject_id','class_subjects']),
    ('course_lessons',   ARRAY['course_id','courses']),
    ('quizzes',          ARRAY['class_subject_id','class_subjects','course_id','courses','lesson_id','course_lessons']),
    ('quiz_questions',   ARRAY['quiz_id','quizzes']),
    ('quiz_attempts',    ARRAY['quiz_id','quizzes','student_id','students']),
    ('lesson_progress',  ARRAY['lesson_id','course_lessons','student_id','students']),
    ('self_assessments', ARRAY['class_subject_id','class_subjects','student_id','students'])
  ) AS t(tbl, args) WHERE args IS NOT NULL
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_same_school ON %I', r.tbl);
    -- « trg_same_school » s'exécute après « trg_fill_school » (ordre alphabétique) : school_id est déjà renseigné.
    EXECUTE format('CREATE TRIGGER trg_same_school BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION assert_same_school(%s)',
      r.tbl, (SELECT string_agg(quote_literal(a), ', ') FROM unnest(r.args) a));
  END LOOP;
END $$;--> statement-breakpoint

-- 2. Double authentification : un code TOTP déjà accepté ne peut pas être rejoué dans sa fenêtre de validité.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_step bigint;
