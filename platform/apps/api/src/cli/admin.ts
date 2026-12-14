import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { recordAudit } from '../audit/audit-log';
import { Pool } from 'pg';
import { createWorkerUser, issueToken, provisionOrganization, syncAgents, syncSkills } from '../agents/provisioning';
import { readSkillTree } from '../agents/skill-files';
import { TenantDb } from '../db/tenant-db';

const USAGE = `Usage (DATABASE_OWNER_URL must be set):
  admin provision   --org-slug bluemoney --org-name Bluemoney --email you@example.com --name "Your Name" [--monthly-cap 30]
  admin sync-agents --org <uuid>
  admin sync-skills --org <uuid> --dir <folder with */SKILL.md>
  admin issue-token --org <uuid> --user <uuid> --label laptop
  admin create-worker --org <uuid> --slug bluemoney   (service user + token for the GOS worker)
  admin set-brand   --org <uuid> --file brands/bluemoney/brand.yaml [--project <slug>] (default: every project)`;

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      'org-slug': { type: 'string' }, 'org-name': { type: 'string' }, email: { type: 'string' }, name: { type: 'string' },
      'monthly-cap': { type: 'string', default: '30' }, org: { type: 'string' }, dir: { type: 'string' },
      user: { type: 'string' }, label: { type: 'string', default: 'cli' }, file: { type: 'string' }, project: { type: 'string' }, slug: { type: 'string' },
    },
  });
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('DATABASE_OWNER_URL is not set');
  const need = (key: keyof typeof values): string => {
    const v = values[key];
    if (typeof v !== 'string' || !v) throw new Error(`--${key} is required\n\n${USAGE}`);
    return v;
  };
  const pool = new Pool({ connectionString: url, max: 2 });
  const db = new TenantDb(pool);
  try {
    switch (command) {
      case 'provision': {
        const r = await provisionOrganization(db, pool, {
          orgSlug: need('org-slug'), orgName: need('org-name'), ownerEmail: need('email').toLowerCase(),
          ownerName: need('name'), monthlyCapUsd: Number(need('monthly-cap')),
        });
        console.log(JSON.stringify({ orgId: r.orgId, userId: r.userId, projects: r.projects }, null, 2));
        console.log(`\nAPI token (shown once, store it in your password manager):\n${r.token}`);
        break;
      }
      case 'sync-agents':
        console.log(`agents synced: ${await syncAgents(db, need('org'))}`);
        break;
      case 'sync-skills': {
        const { skills, skipped } = await readSkillTree(need('dir'));
        const r = await syncSkills(db, need('org'), skills);
        console.log(`skills upserted: ${r.upserted}`);
        if (skipped.length) console.log(`skipped (invalid name or empty): ${skipped.join(', ')}`);
        if (r.missing.length) console.log(`assigned in catalog but not in registry: ${r.missing.join(', ')}`);
        break;
      }
      case 'issue-token':
        console.log(await issueToken(db, need('org'), need('user'), need('label')));
        break;
      case 'create-worker': {
        const r = await createWorkerUser(db, pool, need('org'), need('slug'));
        console.log(`worker user ${r.userId}\nToken (shown once, put it in GOS's .env as CORE_API_TOKEN):\n${r.token}`);
        break;
      }
      case 'set-brand': {
        const text = await readFile(need('file'), 'utf8');
        const project = values.project ?? null;
        const n = await db.withTenant(need('org'), async (c) => {
          const r = await c.query('UPDATE projects SET brand_profile = $1 WHERE $2::text IS NULL OR slug = $2', [text, project]);
          await recordAudit(c, { actorType: 'system', actorId: 'admin-cli', action: 'project.brand_updated', payload: { project, projects: r.rowCount } });
          return r.rowCount;
        });
        console.log(`brand profile set on ${n} project(s)`);
        break;
      }
      default:
        console.log(USAGE);
        process.exitCode = command ? 1 : 0;
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
