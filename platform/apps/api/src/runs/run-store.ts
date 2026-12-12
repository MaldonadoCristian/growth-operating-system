import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { recordAudit } from '../audit/audit-log';

export const RUN_COLUMNS = `r.id, r.project_id, a.key AS agent_key, r.status, r.input, r.output, r.error, r.model,
  r.input_tokens, r.output_tokens, r.reserved_usd, r.cost_usd, r.content_piece_id, r.pipeline_step,
  r.created_at, r.started_at, r.finished_at`;

export interface RunRequest {
  projectId: string;
  agentKey: string;
  idempotencyKey: string;
  requestedBy: string;
  /** Who asked: a person (API) or the system (pipeline). */
  actorType: 'human' | 'system';
  input: { brief: string; context?: Record<string, unknown> | undefined; format?: string; web_search?: number };
  contentPieceId?: string;
  pipelineStep?: string;
}

export interface StoredRun {
  id: string;
  project_id: string;
  agent_key: string;
  status: string;
  [column: string]: unknown;
}

/**
 * Inserts a queued run inside the caller's tenant transaction. The same
 * idempotency key returns the existing run; reusing it for another agent or
 * project is a conflict. The caller enqueues after commit.
 */
export async function createRun(c: PoolClient, req: RunRequest): Promise<{ run: StoredRun; created: boolean }> {
  const agent = await c.query<{ id: string }>('SELECT id FROM agents WHERE key = $1 AND enabled', [req.agentKey]);
  if (!agent.rowCount) throw new NotFoundException(`Agent ${req.agentKey} not found or disabled`);
  const project = await c.query('SELECT 1 FROM projects WHERE id = $1', [req.projectId]);
  if (!project.rowCount) throw new NotFoundException('Project not found');
  const inserted = await c.query<{ id: string }>(
    `INSERT INTO agent_runs (organization_id, project_id, agent_id, idempotency_key, requested_by, input, content_piece_id, pipeline_step)
     VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (organization_id, idempotency_key) DO NOTHING RETURNING id`,
    [req.projectId, agent.rows[0]!.id, req.idempotencyKey, req.requestedBy, JSON.stringify(req.input),
      req.contentPieceId ?? null, req.pipelineStep ?? null],
  );
  const created = inserted.rowCount === 1;
  const { rows } = await c.query<StoredRun>(
    `SELECT ${RUN_COLUMNS} FROM agent_runs r JOIN agents a ON a.id = r.agent_id WHERE r.idempotency_key = $1`,
    [req.idempotencyKey],
  );
  const run = rows[0]!;
  if (!created && (run.project_id !== req.projectId || run.agent_key !== req.agentKey)) {
    throw new ConflictException('idempotencyKey already used for a different run');
  }
  if (created) {
    await recordAudit(c, {
      actorType: req.actorType, actorId: req.requestedBy, action: 'agent_run.requested', projectId: req.projectId,
      targetType: 'agent_run', targetId: run.id,
      payload: { agent: req.agentKey, ...(req.pipelineStep ? { step: req.pipelineStep } : {}) },
    });
  }
  return { run, created };
}
