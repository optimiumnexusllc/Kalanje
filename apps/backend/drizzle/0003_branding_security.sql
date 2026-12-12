-- Marque blanche : cloisonnement, synchronisation, droits
-- Lecture : la marque plateforme (school_id nul) est visible de tous ; écriture réservée à l'établissement ou au super-admin.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['brandings', 'brand_assets'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY brand_read ON %I FOR SELECT USING (app_bypass() OR school_id IS NULL OR school_id = ANY (app_tenants()))', t);
    EXECUTE format('CREATE POLICY brand_insert ON %I FOR INSERT WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()))', t);
    EXECUTE format('CREATE POLICY brand_update ON %I FOR UPDATE USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()))', t);
    EXECUTE format('CREATE POLICY brand_delete ON %I FOR DELETE USING (app_bypass() OR school_id = ANY (app_tenants()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['branding_history', 'custom_domains'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (app_bypass() OR school_id = ANY (app_tenants())) WITH CHECK (app_bypass() OR school_id = ANY (app_tenants()))', t);
  END LOOP;
  -- Capture pour la synchronisation (les instances locales reçoivent la marque de leur école et celle de la plateforme)
  FOREACH t IN ARRAY ARRAY['brandings', 'brand_assets', 'custom_domains'] LOOP
    EXECUTE format('CREATE TRIGGER trg_sync AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_capture()', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kalanje_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON brandings, branding_history, brand_assets, custom_domains TO kalanje_app;
  END IF;
END $$;
