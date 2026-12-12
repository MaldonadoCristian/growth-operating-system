import { Body, Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { recordAudit } from '../audit/audit-log';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';

const CreateProject = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  name: z.string().min(1).max(200),
  kind: z.enum(['own_brand', 'own_business', 'client', 'internal']),
});

const SetBudget = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  capUsd: z.number().min(0).max(1_000_000),
});

@Controller()
@UseGuards(AuthGuard)
export class ProjectsController {
  constructor(@Inject(TENANT_DB) private readonly db: TenantDb) {}

  @Get('projects')
  async list(@Auth() auth: AuthContext) {
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query('SELECT id, slug, name, kind, created_at FROM projects ORDER BY name')).rows,
    );
  }

  @Post('projects')
  async create(@Auth() auth: AuthContext, @Body() body: unknown) {
    requireRole(auth, 'admin');
    const dto = parseBody(CreateProject, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO projects (organization_id, slug, name, kind) VALUES (app.current_org(), $1, $2, $3)
         RETURNING id, slug, name, kind, created_at`,
        [dto.slug, dto.name, dto.kind],
      );
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'project.created', projectId: rows[0]!.id,
        targetType: 'project', targetId: rows[0]!.id,
      });
      return rows[0];
    });
  }

  @Get('projects/:id/budgets')
  async budgets(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(
        `SELECT to_char(period_month, 'YYYY-MM') AS month, cap_usd, reserved_usd, spent_usd
         FROM budgets WHERE project_id = $1 ORDER BY period_month DESC`,
        [id],
      )).rows,
    );
  }

  /** Admins set the monthly cap; agents can never change it. */
  @Put('projects/:id/budget')
  async setBudget(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'admin');
    const dto = parseBody(SetBudget, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const project = await c.query('SELECT 1 FROM projects WHERE id = $1', [id]);
      if (!project.rowCount) throw new NotFoundException('Project not found');
      const { rows } = await c.query(
        `INSERT INTO budgets (organization_id, project_id, period_month, cap_usd)
         VALUES (app.current_org(), $1, to_date($2, 'YYYY-MM'), $3)
         ON CONFLICT (project_id, period_month) DO UPDATE SET cap_usd = EXCLUDED.cap_usd
         RETURNING to_char(period_month, 'YYYY-MM') AS month, cap_usd, reserved_usd, spent_usd`,
        [id, dto.month, dto.capUsd],
      );
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'budget.cap_set', projectId: id,
        targetType: 'project', targetId: id, payload: { month: dto.month, cap_usd: dto.capUsd },
      });
      return rows[0];
    });
  }
}
