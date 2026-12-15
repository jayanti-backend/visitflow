-- Extensions used by later milestones:
--   btree_gist: room double-booking exclusion constraint (M2)
--   pg_trgm:    fuzzy candidate name search (M1)
-- On managed Postgres (RDS) these are allow-listed; the migration role needs rds_superuser or pre-created extensions.
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint

-- audit_logs is append-only: block UPDATE and DELETE at the database level.
-- Retention purges (if ever needed) must run as a separate privileged role with the trigger disabled explicitly.
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
