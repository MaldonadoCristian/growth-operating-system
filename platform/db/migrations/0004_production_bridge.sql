-- 0004 · Structured scripts and the bridge to the GOS production worker.

ALTER TABLE projects
  ADD COLUMN gos_brand text NOT NULL DEFAULT 'bluemoney' CHECK (gos_brand ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  ADD COLUMN narration_words_min smallint NOT NULL DEFAULT 80,
  ADD COLUMN narration_words_max smallint NOT NULL DEFAULT 170,
  ADD CHECK (narration_words_min > 0 AND narration_words_min < narration_words_max);

ALTER TABLE content_pieces ADD COLUMN script_json jsonb;

CREATE TYPE production_status AS ENUM ('queued', 'claimed', 'qa_passed', 'qa_failed', 'failed');

-- One job per approved revision. The GOS worker claims it over the API,
-- produces the video and reports back; it never decides anything itself.
CREATE TABLE production_jobs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   uuid NOT NULL,
  project_id        uuid NOT NULL,
  content_piece_id  uuid NOT NULL,
  approval_id       uuid NOT NULL REFERENCES approvals(id),
  gos_brand         text NOT NULL,
  script_json       jsonb NOT NULL,
  approved_by_name  text NOT NULL,
  status            production_status NOT NULL DEFAULT 'queued',
  attempts          smallint NOT NULL DEFAULT 0,
  claimed_by        text,
  claimed_at        timestamptz,
  gos_content_id    text,
  result            jsonb,
  error             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  finished_at       timestamptz,
  UNIQUE (approval_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES projects (id, organization_id),
  FOREIGN KEY (content_piece_id, organization_id) REFERENCES content_pieces (id, organization_id)
);
CREATE INDEX production_jobs_queue ON production_jobs (organization_id, status, created_at);

ALTER TABLE production_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE production_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON production_jobs
  USING (organization_id = app.current_org()) WITH CHECK (organization_id = app.current_org());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'creative_os_app') THEN
    GRANT SELECT, INSERT, UPDATE ON production_jobs TO creative_os_app;
  END IF;
END $$;
