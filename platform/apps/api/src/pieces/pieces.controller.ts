import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { recordAudit } from '../audit/audit-log';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';
import { CREATIVE_PIPELINE } from './tokens';
import type { CreativePipeline } from './pipeline';

const CreatePiece = z.object({
  idempotencyKey: z.string().min(8).max(200),
  topic: z.string().min(2).max(300).optional(),
  notes: z.string().max(5000).optional(),
});
const Daily = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const Decision = z.object({
  decision: z.enum(['approved', 'changes_requested', 'rejected']),
  comment: z.string().max(5000).default(''),
});
const Brand = z.object({
  brandProfile: z.string().max(20_000),
  dailyPieces: z.number().int().min(0).max(10),
});
const STATUSES = ['in_progress', 'awaiting_approval', 'approved', 'rejected', 'failed', 'blocked_budget'];

@Controller()
@UseGuards(AuthGuard)
export class PiecesController {
  constructor(
    @Inject(TENANT_DB) private readonly db: TenantDb,
    @Inject(CREATIVE_PIPELINE) private readonly pipeline: CreativePipeline,
  ) {}

  @Post('projects/:projectId/pieces')
  async create(
    @Auth() auth: AuthContext, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() body: unknown,
    @Res({ passthrough: true }) res: { status(code: number): unknown },
  ) {
    requireRole(auth, 'operator');
    const dto = parseBody(CreatePiece, body);
    const r = await this.pipeline.create(auth.orgId, auth.userId, projectId, dto);
    res.status(r.created ? 202 : 200);
    return { id: r.piece.id, created: r.created };
  }

  /** For the daily n8n workflow: one piece per daily slot of each unit. Idempotent per date. */
  @Post('pieces/daily')
  @HttpCode(200)
  async daily(@Auth() auth: AuthContext, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const { date } = parseBody(Daily, body);
    return this.pipeline.createDaily(auth.orgId, auth.userId, date);
  }

  @Get('pieces')
  async list(@Auth() auth: AuthContext, @Query('status') status?: string) {
    const filter = status && STATUSES.includes(status) ? status : null;
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(
        `SELECT p.id, p.project_id, pr.name AS project_name, p.topic, p.status, p.step, p.revision, p.error,
                p.created_at, p.updated_at
         FROM content_pieces p JOIN projects pr ON pr.id = p.project_id
         WHERE $1::piece_status IS NULL OR p.status = $1::piece_status
         ORDER BY p.updated_at DESC LIMIT 100`,
        [filter],
      )).rows,
    );
  }

  @Get('pieces/:id')
  async get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(auth.orgId, async (c) => {
      const piece = await c.query(
        `SELECT p.*, pr.name AS project_name FROM content_pieces p JOIN projects pr ON pr.id = p.project_id WHERE p.id = $1`,
        [id],
      );
      if (!piece.rowCount) throw new NotFoundException();
      const approvals = await c.query(
        `SELECT a.revision, a.decision, a.comment, a.decided_at, u.display_name AS decided_by
         FROM approvals a JOIN users u ON u.id = a.decided_by WHERE a.content_piece_id = $1 ORDER BY a.decided_at`,
        [id],
      );
      const cost = await c.query<{ cost: string }>(
        'SELECT coalesce(sum(cost_usd), 0) AS cost FROM agent_runs WHERE content_piece_id = $1', [id],
      );
      const production = await c.query(
        `SELECT id, status, attempts, gos_content_id, result, error, created_at, finished_at
         FROM production_jobs WHERE content_piece_id = $1 ORDER BY created_at`,
        [id],
      );
      const { organization_id: _org, idempotency_key: _key, script_json: _json, ...rest } = piece.rows[0];
      return { ...rest, approvals: approvals.rows, production: production.rows, cost_usd: Number(cost.rows[0]!.cost) };
    });
  }

  /** Approving is a person's call: admin or owner, never an agent. */
  @Post('pieces/:id/decision')
  @HttpCode(200)
  async decide(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'admin');
    const dto = parseBody(Decision, body);
    await this.pipeline.decide(auth.orgId, auth.userId, id, dto.decision, dto.comment);
    return { ok: true };
  }

  @Put('projects/:id/brand')
  async setBrand(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'admin');
    const dto = parseBody(Brand, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const r = await c.query('UPDATE projects SET brand_profile = $2, daily_pieces = $3 WHERE id = $1', [id, dto.brandProfile, dto.dailyPieces]);
      if (!r.rowCount) throw new NotFoundException();
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'project.brand_updated', projectId: id,
        targetType: 'project', targetId: id, payload: { daily_pieces: dto.dailyPieces },
      });
      return { ok: true };
    });
  }
}
