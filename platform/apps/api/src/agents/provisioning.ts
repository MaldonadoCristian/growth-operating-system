import type { PoolClient } from 'pg';
import { generateApiToken, hashApiToken } from '../auth/api-token';
import { recordAudit } from '../audit/audit-log';
import { TenantDb } from '../db/tenant-db';
import { AGENT_CATALOG, DEFAULT_MODEL, systemPromptFor, type AgentDefinition } from './catalog';
import type { SkillFile } from './skill-files';

/** The five Bluemoney Media Engine units. */
export const MEDIA_UNITS = [
  { slug: 'football-culture', name: 'Football Culture', kind: 'own_brand' },
  { slug: 'streetwear-culture', name: 'Streetwear Culture', kind: 'own_brand' },
  { slug: 'brand-stories', name: 'Brand Stories', kind: 'own_brand' },
  { slug: 'vintage-fardo', name: 'Vintage & Fardo', kind: 'own_business' },
  { slug: 'bluemoney', name: 'Bluemoney', kind: 'own_brand' },
] as const;

const SYSTEM = { actorType: 'system', actorId: 'provisioning' } as const;

async function newId(client: PoolClient): Promise<string> {
  return (await client.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
}

export interface ProvisionInput {
  orgSlug: string;
  orgName: string;
  ownerEmail: string;
  ownerName: string;
  monthlyCapUsd: number;
}

export interface ProvisionResult {
  orgId: string;
  userId: string;
  token: string;
  projects: Record<string, string>;
}

/**
 * Creates an organization, its owner, an API token, the five unit projects with
 * a budget for the current month, and the agent catalog. Runs as the owner role.
 */
export async function provisionOrganization(ownerDb: TenantDb, pool: { connect(): Promise<PoolClient> }, input: ProvisionInput): Promise<ProvisionResult> {
  const client = await pool.connect();
  let orgId: string;
  let userId: string;
  try {
    orgId = await newId(client);
    userId = await newId(client);
  } finally {
    client.release();
  }
  const token = generateApiToken();
  const projects: Record<string, string> = {};
  await ownerDb.withTenant(orgId, async (c) => {
    await c.query('INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3)', [orgId, input.orgSlug, input.orgName]);
    await c.query('INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)', [userId, input.ownerEmail, input.ownerName]);
    await c.query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner')", [orgId, userId]);
    await c.query('INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, $3)', [userId, hashApiToken(token), 'provisioning']);
    for (const unit of MEDIA_UNITS) {
      const { rows } = await c.query<{ id: string }>(
        'INSERT INTO projects (organization_id, slug, name, kind, daily_pieces) VALUES ($1, $2, $3, $4, 1) RETURNING id',
        [orgId, unit.slug, unit.name, unit.kind],
      );
      projects[unit.slug] = rows[0]!.id;
      await c.query(
        `INSERT INTO budgets (organization_id, project_id, period_month, cap_usd)
         VALUES ($1, $2, date_trunc('month', now())::date, $3)`,
        [orgId, rows[0]!.id, input.monthlyCapUsd],
      );
    }
    await recordAudit(c, { ...SYSTEM, action: 'organization.provisioned', targetType: 'organization', targetId: orgId });
  });
  await syncAgents(ownerDb, orgId);
  return { orgId, userId, token, projects };
}

/** Upserts the agent catalog. Prompts, model and limits follow the code; `enabled` is left as set. */
export async function syncAgents(ownerDb: TenantDb, orgId: string, catalog: AgentDefinition[] = AGENT_CATALOG): Promise<number> {
  return ownerDb.withTenant(orgId, async (c) => {
    for (const a of catalog) {
      await c.query(
        `INSERT INTO agents (organization_id, key, name, department, description, system_prompt, model, effort, autonomy_level, max_cost_usd_per_run)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (organization_id, key) DO UPDATE SET
           name = EXCLUDED.name, department = EXCLUDED.department, description = EXCLUDED.description,
           system_prompt = EXCLUDED.system_prompt, model = EXCLUDED.model, effort = EXCLUDED.effort,
           autonomy_level = EXCLUDED.autonomy_level, max_cost_usd_per_run = EXCLUDED.max_cost_usd_per_run`,
        [orgId, a.key, a.name, a.department, a.description, systemPromptFor(a), DEFAULT_MODEL, a.effort, a.autonomyLevel, a.maxCostUsdPerRun],
      );
    }
    await recordAudit(c, { ...SYSTEM, action: 'agent.catalog_synced', payload: { count: catalog.length } });
    return catalog.length;
  });
}

/**
 * Upserts skills and rebuilds assignments from the catalog. Returns catalog skill
 * names that are not in the registry, so a missing skill is visible, not invented.
 */
export async function syncSkills(
  ownerDb: TenantDb,
  orgId: string,
  skills: SkillFile[],
  catalog: AgentDefinition[] = AGENT_CATALOG,
): Promise<{ upserted: number; missing: string[] }> {
  return ownerDb.withTenant(orgId, async (c) => {
    for (const s of skills) {
      await c.query(
        `INSERT INTO skills (organization_id, source, name, description, instructions, content_sha256)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (organization_id, name) DO UPDATE SET
           source = EXCLUDED.source, description = EXCLUDED.description, instructions = EXCLUDED.instructions,
           content_sha256 = EXCLUDED.content_sha256, synced_at = now()`,
        [orgId, s.source, s.name, s.description, s.instructions, s.sha256],
      );
    }
    const { rows } = await c.query<{ id: string; name: string }>('SELECT id, name FROM skills');
    const byName = new Map(rows.map((r) => [r.name, r.id]));
    const agents = await c.query<{ id: string; key: string }>('SELECT id, key FROM agents');
    const agentByKey = new Map(agents.rows.map((r) => [r.key, r.id]));
    const missing = new Set<string>();
    for (const a of catalog) {
      const agentId = agentByKey.get(a.key);
      if (!agentId) continue;
      await c.query('DELETE FROM skill_assignments WHERE agent_id = $1', [agentId]);
      for (const name of a.skills) {
        const skillId = byName.get(name);
        if (!skillId) {
          missing.add(name);
          continue;
        }
        await c.query('INSERT INTO skill_assignments (organization_id, agent_id, skill_id) VALUES ($1, $2, $3)', [orgId, agentId, skillId]);
      }
    }
    await recordAudit(c, { ...SYSTEM, action: 'skill.registry_synced', payload: { upserted: skills.length, missing: [...missing] } });
    return { upserted: skills.length, missing: [...missing].sort() };
  });
}

/** Issues another API token for an existing member. The token is returned once. */
export async function issueToken(ownerDb: TenantDb, orgId: string, userId: string, label: string): Promise<string> {
  const token = generateApiToken();
  await ownerDb.withTenant(orgId, async (c) => {
    const member = await c.query('SELECT 1 FROM memberships WHERE user_id = $1', [userId]);
    if (!member.rowCount) throw new Error('User is not a member of this organization');
    await c.query('INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, $3)', [userId, hashApiToken(token), label]);
    await recordAudit(c, { ...SYSTEM, action: 'api_token.issued', targetType: 'user', targetId: userId, payload: { label } });
  });
  return token;
}

/** A service member (role operator) for the GOS production worker, with its token. Returned once. */
export async function createWorkerUser(ownerDb: TenantDb, pool: { connect(): Promise<PoolClient> }, orgId: string, slug: string): Promise<{ userId: string; token: string }> {
  const client = await pool.connect();
  let userId: string;
  try {
    userId = await newId(client);
  } finally {
    client.release();
  }
  const token = generateApiToken();
  await ownerDb.withTenant(orgId, async (c) => {
    await c.query('INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)', [userId, `gos-worker@${slug}.local`, 'GOS worker']);
    await c.query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'operator')", [orgId, userId]);
    await c.query('INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, $3)', [userId, hashApiToken(token), 'gos-worker']);
    await recordAudit(c, { ...SYSTEM, action: 'api_token.issued', targetType: 'user', targetId: userId, payload: { label: 'gos-worker' } });
  });
  return { userId, token };
}
