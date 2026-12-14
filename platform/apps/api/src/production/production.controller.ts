import { Body, ConflictException, Controller, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { recordAudit } from '../audit/audit-log';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { GosScript, toGosJson } from '../pieces/gos-script';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';

const Claim = z.object({ worker: z.string().min(1).max(100) });
const Result = z.object({
  status: z.enum(['qa_passed', 'qa_failed', 'failed']),
  gosContentId: z.string().max(200).optional(),
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.string().max(4000).optional(),
});
/** A claim older than this is considered lost (worker crashed) and goes back to the queue. */
const STALE_AFTER = '3 hours';
const MAX_ATTEMPTS = 3;

/**
 * Bridge for the GOS production worker. The worker polls with an operator
 * token, produces the video from the approved script and reports the outcome.
 */
@Controller('production')
@UseGuards(AuthGuard)
export class ProductionController {
  constructor(@Inject(TENANT_DB) private readonly db: TenantDb) {}

  @Post('claim')
  @HttpCode(200)
  async claim(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: { status(code: number): unknown }) {
    requireRole(auth, 'operator');
    const { worker } = parseBody(Claim, body);
    const job = await this.db.withTenant(auth.orgId, async (c) => {
      await c.query(
        `UPDATE production_jobs SET status = CASE WHEN attempts >= $1 THEN 'failed'::production_status ELSE 'queued' END,
           error = CASE WHEN attempts >= $1 THEN 'El worker no respondió después de varios intentos' ELSE error END
         WHERE status = 'claimed' AND claimed_at < now() - $2::interval`,
        [MAX_ATTEMPTS, STALE_AFTER],
      );
      const { rows } = await c.query<{ id: string; project_id: string; content_piece_id: string; gos_brand: string; script_json: unknown; approved_by_name: string; topic: string | null; notes: string }>(
        `SELECT j.id, j.project_id, j.content_piece_id, j.gos_brand, j.script_json, j.approved_by_name, p.topic, p.notes
         FROM production_jobs j JOIN content_pieces p ON p.id = j.content_piece_id
         WHERE j.status = 'queued' ORDER BY j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,
      );
      const row = rows[0];
      if (!row) return undefined;
      await c.query(
        "UPDATE production_jobs SET status = 'claimed', claimed_by = $2, claimed_at = now(), attempts = attempts + 1 WHERE id = $1",
        [row.id, worker],
      );
      await recordAudit(c, {
        actorType: 'system', actorId: worker, action: 'production_job.claimed', projectId: row.project_id,
        targetType: 'production_job', targetId: row.id,
      });
      const script = GosScript.parse(row.script_json);
      return {
        id: row.id,
        contentPieceId: row.content_piece_id,
        brand: row.gos_brand,
        topic: row.topic ?? script.title,
        notes: row.notes,
        approvedBy: row.approved_by_name,
        script: toGosJson(script, ''),
      };
    });
    if (!job) {
      res.status(204);
      return undefined;
    }
    return job;
  }

  @Post(':id/result')
  @HttpCode(200)
  async result(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(Result, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const { rows } = await c.query<{ status: string; project_id: string; claimed_by: string }>(
        'SELECT status, project_id, claimed_by FROM production_jobs WHERE id = $1 FOR UPDATE', [id],
      );
      const job = rows[0];
      if (!job) throw new NotFoundException();
      if (job.status !== 'claimed') throw new ConflictException('Job is not claimed');
      await c.query(
        `UPDATE production_jobs SET status = $2, gos_content_id = $3, result = $4, error = $5, finished_at = now() WHERE id = $1`,
        [id, dto.status, dto.gosContentId ?? null, dto.result ? JSON.stringify(dto.result) : null, dto.error ?? null],
      );
      await recordAudit(c, {
        actorType: 'system', actorId: job.claimed_by, action: `production_job.${dto.status}`, projectId: job.project_id,
        targetType: 'production_job', targetId: id, payload: { gos_content_id: dto.gosContentId ?? null },
      });
      return { ok: true };
    });
  }
}
