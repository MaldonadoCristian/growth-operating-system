import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { RUN_QUEUE, type RunQueue } from '../queue/run-queue';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';
import { createRun, RUN_COLUMNS } from './run-store';

const CreateRun = z.object({
  agentKey: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  idempotencyKey: z.string().min(8).max(200),
  input: z.object({
    brief: z.string().min(1).max(20_000),
    context: z.record(z.string(), z.unknown()).optional(),
  }),
});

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
    const { run, created } = await this.db.withTenant(auth.orgId, (c) =>
      createRun(c, {
        projectId, agentKey: dto.agentKey, idempotencyKey: dto.idempotencyKey,
        requestedBy: auth.userId, actorType: 'human', input: dto.input,
      }),
    );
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
