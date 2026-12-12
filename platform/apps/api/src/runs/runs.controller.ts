import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { recordAudit } from '../audit/audit-log';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { RUN_QUEUE, type RunQueue } from '../queue/run-queue';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';

const CreateRun = z.object({
  agentKey: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  idempotencyKey: z.string().min(8).max(200),
  input: z.object({
    brief: z.string().min(1).max(20_000),
    context: z.record(z.string(), z.unknown()).optional(),
  }),
});

const RUN_COLUMNS = `r.id, r.project_id, a.key AS agent_key, r.status, r.input, r.output, r.error, r.model,
  r.input_tokens, r.output_tokens, r.reserved_usd, r.cost_usd, r.created_at, r.started_at, r.finished_at`;

@Controller()
@UseGuards(AuthGuard)
export class RunsController {
  constructor(
    @Inject(TENANT_DB) private readonly db: TenantDb,
    @Inject(RUN_QUEUE) private readonly queue: RunQueue,
  ) {}

  /**
   * Idempotent: the same idempotencyKey returns the existing run (200) instead of
   * creating a second one (202). A key reused for a different agent/project is a 409.
   */
  @Post('projects/:projectId/agent-runs')
  async create(
    @Auth() auth: AuthContext,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ) {
    requireRole(auth, 'operator');
    const dto = parseBody(CreateRun, body);
    const { run, created } = await this.db.withTenant(auth.orgId, async (c) => {
      const agent = await c.query<{ id: string }>('SELECT id FROM agents WHERE key = $1 AND enabled', [dto.agentKey]);
      if (!agent.rowCount) throw new NotFoundException('Agent not found or disabled');
      const project = await c.query('SELECT 1 FROM projects WHERE id = $1', [projectId]);
      if (!project.rowCount) throw new NotFoundException('Project not found');
      const inserted = await c.query<{ id: string }>(
        `INSERT INTO agent_runs (organization_id, project_id, agent_id, idempotency_key, requested_by, input)
         VALUES (app.current_org(), $1, $2, $3, $4, $5)
         ON CONFLICT (organization_id, idempotency_key) DO NOTHING RETURNING id`,
        [projectId, agent.rows[0]!.id, dto.idempotencyKey, auth.userId, JSON.stringify(dto.input)],
      );
      const created = inserted.rowCount === 1;
      const { rows } = await c.query(
        `SELECT ${RUN_COLUMNS} FROM agent_runs r JOIN agents a ON a.id = r.agent_id WHERE r.idempotency_key = $1`,
        [dto.idempotencyKey],
      );
      const run = rows[0] as { id: string; project_id: string; agent_key: string; status: string };
      if (!created && (run.project_id !== projectId || run.agent_key !== dto.agentKey)) {
        throw new ConflictException('idempotencyKey already used for a different run');
      }
      if (created) {
        await recordAudit(c, {
          actorType: 'human', actorId: auth.userId, action: 'agent_run.requested', projectId,
          targetType: 'agent_run', targetId: run.id, payload: { agent: dto.agentKey },
        });
      }
      return { run, created };
    });
    if (run.status === 'queued') await this.queue.enqueue({ orgId: auth.orgId, runId: run.id });
    res.status(created ? 202 : 200);
    return run;
  }

  @Get('agent-runs/:id')
  async get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(`SELECT ${RUN_COLUMNS} FROM agent_runs r JOIN agents a ON a.id = r.agent_id WHERE r.id = $1`, [id])).rows,
    );
    if (!rows[0]) throw new NotFoundException();
    return rows[0];
  }

  @Get('projects/:projectId/agent-runs')
  @HttpCode(200)
  async list(@Auth() auth: AuthContext, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(
        `SELECT ${RUN_COLUMNS} FROM agent_runs r JOIN agents a ON a.id = r.agent_id
         WHERE r.project_id = $1 ORDER BY r.created_at DESC LIMIT 100`,
        [projectId],
      )).rows,
    );
  }
}
