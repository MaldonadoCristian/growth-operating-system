-- 0003 · Creative department: content pieces that move through
-- research → brief → script → QC, then wait for a human decision.

ALTER TABLE projects
  ADD COLUMN brand_profile text NOT NULL DEFAULT '',
  ADD COLUMN daily_pieces smallint NOT NULL DEFAULT 0 CHECK (daily_pieces BETWEEN 0 AND 10);

CREATE TYPE piece_status AS ENUM (
  'in_progress', 'awaiting_approval', 'approved', 'rejected', 'failed', 'blocked_budget'
);

CREATE TABLE content_pieces (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL,
  project_id       uuid NOT NULL,
  idempotency_key  text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  topic            text,                         -- NULL: research proposes one
  notes            text NOT NULL DEFAULT '',
  status           piece_status NOT NULL DEFAULT 'in_progress',
  step             text NOT NULL DEFAULT 'research'
                     CHECK (step IN ('research', 'brief', 'script', 'review', 'done')),
  revision         smallint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 5),
  research         text,
  brief            text,
  script           text,
  review           text,
  error            text,
  requested_by     text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES projects (id, organization_id)
);
CREATE INDEX content_pieces_status ON content_pieces (organization_id, status, created_at DESC);

ALTER TABLE agent_runs
  ADD COLUMN content_piece_id uuid,
  ADD COLUMN pipeline_step text,
  ADD FOREIGN KEY (content_piece_id, organization_id) REFERENCES content_pieces (id, organization_id);

CREATE TYPE approval_decision AS ENUM ('approved', 'changes_requested', 'rejected');

-- Only people decide: decided_by is a member's user id, never an agent.
CREATE TABLE approvals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  content_piece_id  uuid NOT NULL,
  revision          smallint NOT NULL,
  decision          approval_decision NOT NULL,
  comment           text NOT NULL DEFAULT '',
  decided_by        uuid NOT NULL REFERENCES users(id),
  decided_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (content_piece_id, revision),
  FOREIGN KEY (content_piece_id, organization_id) REFERENCES content_pieces (id, organization_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_pieces', 'approvals'] LOOP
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
    GRANT SELECT, INSERT, UPDATE ON content_pieces TO creative_os_app;
    GRANT SELECT, INSERT ON approvals TO creative_os_app;
  END IF;
END $$;
