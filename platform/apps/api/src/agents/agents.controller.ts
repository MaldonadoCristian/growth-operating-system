import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { Auth, AuthGuard, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { TENANT_DB } from '../tokens';

@Controller('agents')
@UseGuards(AuthGuard)
export class AgentsController {
  constructor(@Inject(TENANT_DB) private readonly db: TenantDb) {}

  @Get()
  async list(@Auth() auth: AuthContext) {
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(
        `SELECT a.key, a.name, a.department, a.description, a.model, a.effort, a.autonomy_level,
                a.max_cost_usd_per_run, a.enabled,
                coalesce(array_agg(s.name ORDER BY s.name) FILTER (WHERE s.name IS NOT NULL), '{}') AS skills
         FROM agents a
         LEFT JOIN skill_assignments sa ON sa.agent_id = a.id
         LEFT JOIN skills s ON s.id = sa.skill_id
         GROUP BY a.id ORDER BY a.department, a.name`,
      )).rows,
    );
  }
}
