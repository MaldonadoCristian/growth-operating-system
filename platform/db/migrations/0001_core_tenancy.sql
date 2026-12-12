-- 0001 · Core tenancy: organizations, users, memberships, projects, audit_events.
-- Isolation is enforced by PostgreSQL Row Level Security, not only by the API.
-- The runtime role (creative_os_app) is neither owner nor BYPASSRLS; FORCE RLS also binds the owner.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS app;

-- Tenant context: set per transaction with set_config('app.org_id', <uuid>, true).
-- Returns NULL when unset, so every tenant policy evaluates to false.
CREATE OR REPLACE FUNCTION app.current_org() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.org_id', true), '')::uuid
$$;

CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email) AND position('@' IN email) > 1),
  display_name  text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE member_role AS ENUM ('owner', 'admin', 'operator', 'viewer');

CREATE TABLE memberships (
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             member_role NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TYPE project_kind AS ENUM ('own_brand', 'own_business', 'client', 'internal');

CREATE TABLE projects (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  slug             text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  name             text NOT NULL,
  kind             project_kind NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, slug),
  -- Lets child tables reference (project, org) together so a row can never
  -- point at a project of another organization.
  UNIQUE (id, organization_id)
);

CREATE TYPE actor_type AS ENUM ('human', 'agent', 'system');

CREATE TABLE audit_events (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id       uuid,
  actor_type       actor_type NOT NULL,
  actor_id         text NOT NULL,
  action           text NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  target_type      text,
  target_id        text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, organization_id) REFERENCES projects (id, organization_id)
);
CREATE INDEX audit_events_org_time ON audit_events (organization_id, occurred_at DESC);

-- Audit log is append-only for everyone, owner included.
CREATE OR REPLACE FUNCTION app.reject_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION app.reject_audit_mutation();
CREATE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_audit_mutation();

-- Row Level Security ---------------------------------------------------------
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON organizations
  USING (id = app.current_org()) WITH CHECK (id = app.current_org());

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_isolation ON memberships
  USING (organization_id = app.current_org()) WITH CHECK (organization_id = app.current_org());

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON projects
  USING (organization_id = app.current_org()) WITH CHECK (organization_id = app.current_org());

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_isolation ON audit_events
  USING (organization_id = app.current_org()) WITH CHECK (organization_id = app.current_org());

-- Users are global, but only visible through a membership of the current org.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY user_visibility ON users FOR SELECT
  USING (EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id));
-- Only provisioning (owner role) can create users: the runtime role has no INSERT grant.
CREATE POLICY user_provisioning ON users FOR INSERT WITH CHECK (true);

-- Grants for the runtime role (created by db/bootstrap.sh) ------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'creative_os_app') THEN
    GRANT USAGE ON SCHEMA public, app TO creative_os_app;
    GRANT EXECUTE ON FUNCTION app.current_org() TO creative_os_app;
    GRANT SELECT, INSERT, UPDATE ON organizations, projects, memberships TO creative_os_app;
    GRANT DELETE ON memberships TO creative_os_app;
    GRANT SELECT ON users TO creative_os_app;
    GRANT SELECT, INSERT ON audit_events TO creative_os_app;
  ELSE
    RAISE WARNING 'role creative_os_app not found: run db/bootstrap.sh before serving the API';
  END IF;
END $$;
