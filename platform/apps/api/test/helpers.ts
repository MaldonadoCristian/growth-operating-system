import { resolve } from 'node:path';
import { Client, Pool } from 'pg';
import { migrate } from '../src/db/migrate';

/**
 * Integration tests run against a real PostgreSQL. TEST_ADMIN_URL must point at
 * a superuser connection on a disposable server (local or CI service).
 */
const ADMIN_URL = process.env.TEST_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB = 'creative_os_test';
const OWNER_PW = 'owner-test-pw';
const APP_PW = 'app-test-pw';

function urlFor(user: string, password: string): string {
  const u = new URL(ADMIN_URL);
  u.username = user;
  u.password = password;
  u.pathname = `/${DB}`;
  return u.toString();
}

export const ownerUrl = urlFor('creative_os_owner', OWNER_PW);
export const appUrl = urlFor('creative_os_app', APP_PW);

export async function resetDatabase(): Promise<void> {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    for (const [role, pw, extra] of [
      ['creative_os_owner', OWNER_PW, 'NOSUPERUSER NOBYPASSRLS'],
      ['creative_os_app', APP_PW, 'NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE'],
    ] as const) {
      const exists = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      const verb = exists.rowCount ? 'ALTER' : 'CREATE';
      await admin.query(`${verb} ROLE ${role} LOGIN ${extra} PASSWORD '${pw}'`);
    }
    await admin.query(`CREATE DATABASE ${DB} OWNER creative_os_owner`);
  } finally {
    await admin.end();
  }
  await migrate(ownerUrl, resolve(__dirname, '../../../db/migrations'));
}

export interface Seed {
  orgA: string;
  orgB: string;
  projectA: string;
  projectB: string;
  userA: string;
}

/** Provisioning runs as the owner, setting the tenant context per org (FORCE RLS binds the owner too). */
export async function seed(): Promise<Seed> {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const insertOrg = async (slug: string, name: string, project: string, kind: string) => {
      await owner.query('BEGIN');
      const { rows } = await owner.query<{ id: string }>('SELECT gen_random_uuid() AS id');
      const id = rows[0]!.id;
      await owner.query("SELECT set_config('app.org_id', $1, true)", [id]);
      await owner.query('INSERT INTO organizations (id, slug, name) VALUES ($1, $2, $3)', [id, slug, name]);
      const p = await owner.query<{ id: string }>(
        'INSERT INTO projects (organization_id, slug, name, kind) VALUES ($1, $2, $3, $4) RETURNING id',
        [id, project, project, kind],
      );
      await owner.query('COMMIT');
      return { org: id, project: p.rows[0]!.id };
    };
    const a = await insertOrg('bluemoney', 'Bluemoney', 'football-culture', 'own_brand');
    const b = await insertOrg('cliente-x', 'Cliente X', 'campana-verano', 'client');

    // No RETURNING: a new user is invisible until it has a membership.
    const userA = (await owner.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
    await owner.query("INSERT INTO users (id, email, display_name) VALUES ($1, 'founder@example.com', 'Founder')", [
      userA,
    ]);
    await owner.query('BEGIN');
    await owner.query("SELECT set_config('app.org_id', $1, true)", [a.org]);
    await owner.query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner')", [
      a.org,
      userA,
    ]);
    await owner.query('COMMIT');
    return { orgA: a.org, orgB: b.org, projectA: a.project, projectB: b.project, userA };
  } finally {
    await owner.end();
  }
}

export function appPool(): Pool {
  return new Pool({ connectionString: appUrl, max: 4 });
}
