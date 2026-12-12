import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit } from '../src/audit/audit-log';
import { TenantContextError, TenantDb } from '../src/db/tenant-db';
import { appPool, resetDatabase, seed, type Seed } from './helpers';

let pool: Pool;
let db: TenantDb;
let s: Seed;

beforeAll(async () => {
  await resetDatabase();
  s = await seed();
  pool = appPool();
  db = new TenantDb(pool);
});

afterAll(async () => {
  await pool?.end();
});

describe('row level security between organizations', () => {
  it('shows a tenant only its own organization and projects', async () => {
    const seen = await db.withTenant(s.orgA, async (c) => ({
      orgs: (await c.query('SELECT id FROM organizations')).rows.map((r) => r.id),
      projects: (await c.query('SELECT id FROM projects')).rows.map((r) => r.id),
    }));
    expect(seen.orgs).toEqual([s.orgA]);
    expect(seen.projects).toEqual([s.projectA]);
  });

  it('returns nothing when no tenant context is set', async () => {
    const { rows } = await pool.query('SELECT id FROM projects');
    expect(rows).toHaveLength(0);
  });

  it('does not leak the tenant setting to the next transaction on the same pool', async () => {
    await db.withTenant(s.orgA, async (c) => c.query('SELECT 1'));
    const { rows } = await pool.query("SELECT current_setting('app.org_id', true) AS v");
    expect(rows[0]?.v ?? '').toBe('');
  });

  it('rejects writing a project into another organization', async () => {
    await expect(
      db.withTenant(s.orgA, (c) =>
        c.query("INSERT INTO projects (organization_id, slug, name, kind) VALUES ($1, 'intrusion', 'x', 'client')", [
          s.orgB,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot update or read rows of another organization by id', async () => {
    const result = await db.withTenant(s.orgA, async (c) => {
      const upd = await c.query("UPDATE projects SET name = 'hacked' WHERE id = $1", [s.projectB]);
      const sel = await c.query('SELECT id FROM projects WHERE id = $1', [s.projectB]);
      return { updated: upd.rowCount, selected: sel.rowCount };
    });
    expect(result).toEqual({ updated: 0, selected: 0 });
  });

  it('only exposes users who belong to the current organization', async () => {
    const inA = await db.withTenant(s.orgA, async (c) => (await c.query('SELECT id FROM users')).rowCount);
    const inB = await db.withTenant(s.orgB, async (c) => (await c.query('SELECT id FROM users')).rowCount);
    expect(inA).toBe(1);
    expect(inB).toBe(0);
  });

  it('refuses a tenant context that is not a UUID', async () => {
    await expect(db.withTenant("x' OR true --", async () => 1)).rejects.toBeInstanceOf(TenantContextError);
  });

  it('runtime role cannot bypass RLS by resetting the setting outside the helper', async () => {
    const client = await pool.connect();
    try {
      await client.query("SELECT set_config('app.org_id', '', false)");
      const { rowCount } = await client.query('SELECT 1 FROM organizations');
      expect(rowCount).toBe(0);
      const { rows } = await client.query('SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user');
      expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    } finally {
      client.release();
    }
  });
});

describe('audit log', () => {
  it('records events in the tenant transaction and hides them from other tenants', async () => {
    const id = await db.withTenant(s.orgA, (c) =>
      recordAudit(c, {
        actorType: 'human',
        actorId: s.userA,
        action: 'project.viewed',
        projectId: s.projectA,
        payload: { via: 'test' },
      }),
    );
    expect(id).toBeGreaterThan(0);
    const inB = await db.withTenant(s.orgB, async (c) => (await c.query('SELECT id FROM audit_events')).rowCount);
    expect(inB).toBe(0);
  });

  it('rolls the audit row back with a failed change', async () => {
    await expect(
      db.withTenant(s.orgA, async (c) => {
        await recordAudit(c, { actorType: 'system', actorId: 'test', action: 'project.renamed' });
        throw new Error('change failed');
      }),
    ).rejects.toThrow('change failed');
    const count = await db.withTenant(s.orgA, async (c) =>
      (await c.query("SELECT 1 FROM audit_events WHERE action = 'project.renamed'")).rowCount,
    );
    expect(count).toBe(0);
  });

  it('is append-only', async () => {
    await expect(db.withTenant(s.orgA, (c) => c.query('UPDATE audit_events SET actor_id = $1', ['x']))).rejects.toThrow(
      /permission denied|append-only/,
    );
    await expect(db.withTenant(s.orgA, (c) => c.query('DELETE FROM audit_events'))).rejects.toThrow(
      /permission denied|append-only/,
    );
  });

  it('rejects an event that points at a project of another organization', async () => {
    await expect(
      db.withTenant(s.orgA, (c) =>
        recordAudit(c, { actorType: 'agent', actorId: 'research', action: 'project.viewed', projectId: s.projectB }),
      ),
    ).rejects.toThrow(/foreign key/);
  });
});
