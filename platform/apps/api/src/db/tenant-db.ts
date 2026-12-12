import type { Pool, PoolClient } from 'pg';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TenantContextError extends Error {}

/**
 * Every tenant query runs inside a transaction whose `app.org_id` setting is
 * transaction-local. PostgreSQL RLS policies read it, so a query without a
 * tenant context sees no tenant rows at all.
 */
export class TenantDb {
  constructor(private readonly pool: Pool) {}

  async withTenant<T>(organizationId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!UUID_RE.test(organizationId)) {
      throw new TenantContextError('organizationId must be a UUID');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.org_id', $1, true)", [organizationId]);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<boolean> {
    const { rows } = await this.pool.query<{ ok: number }>('SELECT 1 AS ok');
    return rows[0]?.ok === 1;
  }
}
