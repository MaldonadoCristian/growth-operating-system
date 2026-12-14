import 'reflect-metadata';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashApiToken } from '../src/auth/api-token';
import { AGENT_CATALOG } from '../src/agents/catalog';
import { provisionOrganization, syncSkills, type ProvisionResult } from '../src/agents/provisioning';
import { parseSkillMarkdown, readSkillTree } from '../src/agents/skill-files';
import { AppModule } from '../src/app.module';
import { loadConfig } from '../src/config';
import { TenantDb } from '../src/db/tenant-db';
import { ModelRefusalError, type ModelProvider, type ModelRequest, type ModelResult } from '../src/llm/model-provider';
import { costUsd } from '../src/llm/pricing';
import { BullRunQueue, RUN_QUEUE, startRunWorker, type RunJob, type RunQueue } from '../src/queue/run-queue';
import { AgentRunner } from '../src/runs/agent-runner';
import { appPool, ownerUrl, resetDatabase } from './helpers';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

class FakeProvider implements ModelProvider {
  requests: ModelRequest[] = [];
  next: (req: ModelRequest) => ModelResult = (req) => ({
    text: 'Guion listo', model: req.model, stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 500 },
  });
  async complete(req: ModelRequest): Promise<ModelResult> {
    this.requests.push(req);
    return this.next(req);
  }
}

class MemoryQueue implements RunQueue {
  jobs: RunJob[] = [];
  async enqueue(job: RunJob) { this.jobs.push(job); }
  async close() {}
}

let app: INestApplication;
let ownerPool: Pool;
let runtimePool: Pool;
let a: ProvisionResult;
let b: ProvisionResult;
const queue = new MemoryQueue();
const provider = new FakeProvider();
let runner: AgentRunner;

const http = (org: ProvisionResult) => ({
  get: (path: string) => request(app.getHttpServer()).get(path).set('authorization', `Bearer ${org.token}`).set('x-organization-id', org.orgId),
  post: (path: string) => request(app.getHttpServer()).post(path).set('authorization', `Bearer ${org.token}`).set('x-organization-id', org.orgId),
  put: (path: string) => request(app.getHttpServer()).put(path).set('authorization', `Bearer ${org.token}`).set('x-organization-id', org.orgId),
});

async function skillDir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'skills-'));
  const write = async (name: string, text: string) => {
    await mkdir(join(root, 'social-media', name), { recursive: true });
    await writeFile(join(root, 'social-media', name, 'SKILL.md'), text);
  };
  await write('caption-writer', '---\nname: caption-writer\ndescription: >\n  Writes captions\n  for posts.\n---\n# Caption writer\nWrite short captions.');
  await write('hook-writer', '---\nname: hook-writer\ndescription: "Hooks"\n---\nWrite hooks.');
  await write('Bad Name', '---\nname: Bad Name\n---\nbody');
  return root;
}

beforeAll(async () => {
  await resetDatabase();
  ownerPool = new Pool({ connectionString: ownerUrl, max: 2 });
  const ownerDb = new TenantDb(ownerPool);
  a = await provisionOrganization(ownerDb, ownerPool, {
    orgSlug: 'bluemoney', orgName: 'Bluemoney', ownerEmail: 'founder@example.com', ownerName: 'Founder', monthlyCapUsd: 30,
  });
  b = await provisionOrganization(ownerDb, ownerPool, {
    orgSlug: 'cliente-x', orgName: 'Cliente X', ownerEmail: 'otro@example.com', ownerName: 'Otro', monthlyCapUsd: 30,
  });
  const { skills } = await readSkillTree(await skillDir());
  await syncSkills(ownerDb, a.orgId, skills);

  const config = loadConfig({ DATABASE_URL: process.env.TEST_APP_URL ?? appUrlFromHelpers(), REDIS_URL });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
    .overrideProvider(RUN_QUEUE).useValue(queue)
    .compile();
  app = moduleRef.createNestApplication();
  await app.init();
  runtimePool = appPool();
  runner = new AgentRunner(new TenantDb(runtimePool), provider);
});

function appUrlFromHelpers(): string {
  // The API always connects as the runtime role (no owner, no BYPASSRLS).
  return ownerUrl.replace('creative_os_owner:owner-test-pw', 'creative_os_app:app-test-pw');
}

afterAll(async () => {
  await app?.close();
  await ownerPool?.end();
  await runtimePool?.end();
});

describe('authentication', () => {
  it('rejects missing, wrong and cross-organization tokens', async () => {
    expect((await request(app.getHttpServer()).get('/projects')).status).toBe(401);
    const wrong = await request(app.getHttpServer()).get('/projects')
      .set('authorization', 'Bearer bmc_nope').set('x-organization-id', a.orgId);
    expect(wrong.status).toBe(401);
    const crossOrg = await request(app.getHttpServer()).get('/projects')
      .set('authorization', `Bearer ${a.token}`).set('x-organization-id', b.orgId);
    expect(crossOrg.status).toBe(401);
  });

  it('stores only the token hash', async () => {
    const { rows } = await ownerPool.query('SELECT token_hash FROM api_tokens');
    expect(rows.some((r) => Buffer.compare(r.token_hash, hashApiToken(a.token)) === 0)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(a.token);
  });

  it('keeps api_tokens unreadable for the runtime role', async () => {
    await expect(runtimePool.query('SELECT * FROM api_tokens')).rejects.toThrow(/permission denied/);
  });
});

describe('projects and agents', () => {
  it('provisions the five media units with a monthly budget', async () => {
    const res = await http(a).get('/projects');
    expect(res.status).toBe(200);
    expect(res.body.map((p: { slug: string }) => p.slug).sort()).toEqual(
      ['bluemoney', 'brand-stories', 'football-culture', 'streetwear-culture', 'vintage-fardo'],
    );
    const budgets = await http(a).get(`/projects/${a.projects['football-culture']}/budgets`);
    expect(Number(budgets.body[0].cap_usd)).toBe(30);
  });

  it('lists the agent catalog with only skills that exist in the registry', async () => {
    const res = await http(a).get('/agents');
    expect(res.body).toHaveLength(AGENT_CATALOG.length);
    const copywriter = res.body.find((x: { key: string }) => x.key === 'copywriter');
    expect(copywriter.skills).toEqual(['caption-writer', 'hook-writer']);
    expect(copywriter.model).toBe('claude-opus-5-5');
  });

  it('creates a project as owner and audits it', async () => {
    const res = await http(a).post('/projects').send({ slug: 'cliente-demo', name: 'Cliente Demo', kind: 'client' });
    expect(res.status).toBe(201);
    // FORCE RLS binds the owner too: without a tenant context the audit row is invisible.
    expect((await ownerPool.query("SELECT 1 FROM audit_events WHERE action = 'project.created'")).rowCount).toBe(0);
    const seen = await new TenantDb(ownerPool).withTenant(a.orgId, async (c) =>
      (await c.query("SELECT actor_id FROM audit_events WHERE action = 'project.created' AND target_id = $1", [res.body.id])).rows,
    );
    expect(seen).toEqual([{ actor_id: a.userId }]);
  });

  it('rejects invalid bodies', async () => {
    const res = await http(a).post('/projects').send({ slug: 'X X', name: '', kind: 'nope' });
    expect(res.status).toBe(400);
  });
});

describe('pricing', () => {
  it('prices cache reads and writes and treats unknown models at the top rate', () => {
    expect(costUsd('claude-opus-5-5', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 })).toBeCloseTo(0.4, 6);
    expect(costUsd('claude-opus-5-5', { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 })).toBeCloseTo(5, 6);
    expect(costUsd('some-future-model', { inputTokens: 1_000_000, outputTokens: 0 })).toBe(8);
    expect(costUsd('claude-opus-5-5', { inputTokens: 0, outputTokens: 0, webSearches: 5 })).toBeCloseTo(0.05, 6);
  });
});

describe('skill files', () => {
  it('parses folded descriptions and skips invalid names', async () => {
    const parsed = parseSkillMarkdown('---\nname: x-skill\ndescription: >\n  one\n  two\n---\nBody', 'dir');
    expect(parsed).toEqual({ name: 'x-skill', description: 'one two', body: 'Body' });
    const { skills, skipped } = await readSkillTree(await skillDir());
    expect(skills.map((s) => s.name).sort()).toEqual(['caption-writer', 'hook-writer']);
    expect(skipped).toHaveLength(1);
  });
});

describe('agent runs', () => {
  const project = () => a.projects['football-culture']!;

  it('is idempotent per key and rejects a key reused for another agent', async () => {
    const body = { agentKey: 'copywriter', idempotencyKey: 'idem-0001', input: { brief: 'Caption para el reel del clásico' } };
    const first = await http(a).post(`/projects/${project()}/agent-runs`).send(body);
    expect(first.status).toBe(202);
    expect(first.body.status).toBe('queued');
    const again = await http(a).post(`/projects/${project()}/agent-runs`).send(body);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    const conflict = await http(a).post(`/projects/${project()}/agent-runs`).send({ ...body, agentKey: 'scriptwriter' });
    expect(conflict.status).toBe(409);
    expect(queue.jobs.at(-1)).toEqual({ orgId: a.orgId, runId: first.body.id });
  });

  it('runs with skills after the rules, settles cost and releases the reservation', async () => {
    const created = await http(a).post(`/projects/${project()}/agent-runs`)
      .send({ agentKey: 'copywriter', idempotencyKey: 'idem-0002', input: { brief: 'Tres captions', context: { unidad: 'Football Culture' } } });
    expect(await runner.execute(a.orgId, created.body.id)).toBe('succeeded');
    const req = provider.requests.at(-1)!;
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.system.indexOf('Operating rules')).toBeLessThan(req.system.indexOf('<skill name="caption-writer">'));
    expect(req.prompt).toContain('<brief>\nTres captions\n</brief>');

    const run = await http(a).get(`/agent-runs/${created.body.id}`);
    expect(run.body.status).toBe('succeeded');
    expect(run.body.output.text).toBe('Guion listo');
    expect(Number(run.body.cost_usd)).toBeCloseTo(costUsd('claude-opus-5-5', { inputTokens: 1000, outputTokens: 500 }), 6);

    const budget = await http(a).get(`/projects/${project()}/budgets`);
    expect(Number(budget.body[0].reserved_usd)).toBe(0);
    expect(Number(budget.body[0].spent_usd)).toBeCloseTo(0.014, 6);

    expect(await runner.execute(a.orgId, created.body.id)).toBe('skipped');
    expect(provider.requests).toHaveLength(1);
  });

  it('records a refusal as failed and still bills its tokens', async () => {
    provider.next = (r) => { throw new ModelRefusalError(r.model, { inputTokens: 200, outputTokens: 0 }, 'cyber'); };
    const created = await http(a).post(`/projects/${project()}/agent-runs`)
      .send({ agentKey: 'research', idempotencyKey: 'idem-0003', input: { brief: 'x' } });
    expect(await runner.execute(a.orgId, created.body.id)).toBe('failed');
    const run = await http(a).get(`/agent-runs/${created.body.id}`);
    expect(run.body.error).toMatch(/ModelRefusalError/);
    expect(Number(run.body.cost_usd)).toBeCloseTo(costUsd('claude-opus-5-5', { inputTokens: 200, outputTokens: 0 }), 6);
    provider.next = new FakeProvider().next;
  });

  it('blocks a run when the monthly budget has no headroom', async () => {
    const month = new Date().toISOString().slice(0, 7);
    const other = a.projects['vintage-fardo']!;
    const cap = await http(a).put(`/projects/${other}/budget`).send({ month, capUsd: 0.1 });
    expect(cap.status).toBe(200);
    const created = await http(a).post(`/projects/${other}/agent-runs`)
      .send({ agentKey: 'operating-director', idempotencyKey: 'idem-0004', input: { brief: 'Plan del mes' } });
    const before = provider.requests.length;
    expect(await runner.execute(a.orgId, created.body.id)).toBe('blocked_budget');
    expect(provider.requests.length).toBe(before);
    expect((await http(a).get(`/agent-runs/${created.body.id}`)).body.status).toBe('blocked_budget');
  });

  it('hides another organization\'s runs', async () => {
    const created = await http(a).post(`/projects/${project()}/agent-runs`)
      .send({ agentKey: 'copywriter', idempotencyKey: 'idem-0005', input: { brief: 'x' } });
    expect((await http(b).get(`/agent-runs/${created.body.id}`)).status).toBe(404);
    expect((await http(b).post(`/projects/${project()}/agent-runs`)
      .send({ agentKey: 'copywriter', idempotencyKey: 'idem-0006', input: { brief: 'x' } })).status).toBe(404);
    expect(await runner.execute(b.orgId, created.body.id)).toBe('skipped');
  });

  it('forbids viewers from requesting runs', async () => {
    const ownerDb = new TenantDb(ownerPool);
    const viewerId = (await ownerPool.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
    const token = 'bmc_viewer-token-for-tests';
    await ownerDb.withTenant(a.orgId, async (c) => {
      await c.query("INSERT INTO users (id, email, display_name) VALUES ($1, 'viewer@example.com', 'Viewer')", [viewerId]);
      await c.query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'viewer')", [a.orgId, viewerId]);
      await c.query("INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, 'test')", [viewerId, hashApiToken(token)]);
    });
    const res = await request(app.getHttpServer()).post(`/projects/${project()}/agent-runs`)
      .set('authorization', `Bearer ${token}`).set('x-organization-id', a.orgId)
      .send({ agentKey: 'copywriter', idempotencyKey: 'idem-0007', input: { brief: 'x' } });
    expect(res.status).toBe(403);
  });
});

describe('BullMQ worker', () => {
  it('processes a queued run exactly once even when enqueued twice', async () => {
    const created = await http(a).post(`/projects/${a.projects['bluemoney']}/agent-runs`)
      .send({ agentKey: 'project-manager', idempotencyKey: `idem-bull-${Date.now()}`, input: { brief: 'Estado' } });
    const bull = new BullRunQueue(REDIS_URL);
    const worker = startRunWorker(REDIS_URL, runner, 2);
    const before = provider.requests.length;
    try {
      const done = new Promise<void>((resolve) => worker.on('completed', () => resolve()));
      await bull.enqueue({ orgId: a.orgId, runId: created.body.id });
      await bull.enqueue({ orgId: a.orgId, runId: created.body.id });
      await done;
      expect((await http(a).get(`/agent-runs/${created.body.id}`)).body.status).toBe('succeeded');
      expect(provider.requests.length).toBe(before + 1);
    } finally {
      await worker.close();
      await bull.close();
    }
  });
});
