-- 0002 · API access tokens, agent/skill registry, budgets and agent runs.

-- API tokens ------------------------------------------------------------------
-- Only the SHA-256 of a token is stored. The runtime role has no access to the
-- table; it authenticates through app.authenticate(), which runs as the owner.
CREATE TABLE api_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
  label       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);
ALTER TABLE api_tokens ENABLE ROW LEVEL SECURITY;  -- no policy: invisible except to the definer function

CREATE OR REPLACE FUNCTION app.authenticate(p_token_hash bytea, p_org uuid)
RETURNS TABLE (user_id uuid, role member_role)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, app AS $$
BEGIN
  PERFORM set_config('app.org_id', p_org::text, true);
  RETURN QUERY
    SELECT t.user_id, m.role
    FROM api_tokens t
    JOIN memberships m ON m.user_id = t.user_id AND m.organization_id = p_org
    WHERE t.token_hash = p_token_hash AND t.revoked_at IS NULL;
END $$;
-- api_tokens has RLS without FORCE, so the owner (definer) can read it.
REVOKE ALL ON FUNCTION app.authenticate(bytea, uuid) FROM PUBLIC;

-- Skills ----------------------------------------------------------------------
CREATE TABLE skills (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source           text NOT NULL,              -- e.g. social-media-skills/skills
  name             text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  description      text NOT NULL DEFAULT '',
  instructions     text NOT NULL,              -- SKILL.md body, injected into the agent system prompt
  content_sha256   text NOT NULL,
  synced_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name),
  UNIQUE (id, organization_id)
);

-- Agents ----------------------------------------------------------------------
CREATE TYPE effort_level AS ENUM ('low', 'medium', 'high', 'xhigh', 'max');

CREATE TABLE agents (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key                   text NOT NULL CHECK (key ~ '^[a-z][a-z0-9-]{1,63}$'),
  name                  text NOT NULL,
  department            text NOT NULL,
  description           text NOT NULL,
  system_prompt         text NOT NULL,
  model                 text NOT NULL,
  effort                effort_level NOT NULL DEFAULT 'medium',
  autonomy_level        smallint NOT NULL DEFAULT 2 CHECK (autonomy_level BETWEEN 1 AND 4),
  max_cost_usd_per_run  numeric(10, 4) NOT NULL CHECK (max_cost_usd_per_run > 0),
  enabled               boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, key),
  UNIQUE (id, organization_id)
);

CREATE TABLE skill_assignments (
  organization_id  uuid NOT NULL,
  agent_id         uuid NOT NULL,
  skill_id         uuid NOT NULL,
  PRIMARY KEY (agent_id, skill_id),
  FOREIGN KEY (agent_id, organization_id) REFERENCES agents (id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (skill_id, organization_id) REFERENCES skills (id, organization_id) ON DELETE CASCADE
);

-- Budgets ---------------------------------------------------------------------
CREATE TABLE budgets (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  project_id       uuid NOT NULL,
  period_month     date NOT NULL CHECK (period_month = date_trunc('month', period_month)::date),
  cap_usd          numeric(12, 4) NOT NULL CHECK (cap_usd >= 0),
  -- reserved = money held by runs in flight; spent = settled cost of finished runs.
  reserved_usd     numeric(12, 6) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
  spent_usd        numeric(12, 6) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  UNIQUE (project_id, period_month),
  FOREIGN KEY (project_id, organization_id) REFERENCES projects (id, organization_id)
);

-- Agent runs ------------------------------------------------------------------
CREATE TYPE run_status AS ENUM ('queued', 'running', 'succeeded', 'failed', 'blocked_budget');

CREATE TABLE agent_runs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  project_id        uuid NOT NULL,
  agent_id          uuid NOT NULL,
  idempotency_key   text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  requested_by      text NOT NULL,
  status            run_status NOT NULL DEFAULT 'queued',
  input             jsonb NOT NULL,
  output            jsonb,
  error             text,
  model             text,
  input_tokens      integer,
  output_tokens     integer,
  reserved_usd      numeric(10, 6) NOT NULL DEFAULT 0,
  cost_usd          numeric(10, 6),
  attempts          smallint NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  started_at        timestamptz,
  finished_at       timestamptz,
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (project_id, organization_id) REFERENCES projects (id, organization_id),
  FOREIGN KEY (agent_id, organization_id) REFERENCES agents (id, organization_id)
);
CREATE INDEX agent_runs_project_created ON agent_runs (project_id, created_at DESC);

-- RLS for every tenant table ------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['skills', 'agents', 'skill_assignments', 'budgets', 'agent_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = app.current_org()) WITH CHECK (organization_id = app.current_org())',
      t);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'creative_os_app') THEN
    GRANT EXECUTE ON FUNCTION app.authenticate(bytea, uuid) TO creative_os_app;
    GRANT SELECT ON skills, agents, skill_assignments TO creative_os_app;
    GRANT SELECT, INSERT, UPDATE ON budgets, agent_runs TO creative_os_app;
  END IF;
END $$;
