import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashApiToken } from '../src/auth/api-token';
import { provisionOrganization, type ProvisionResult } from '../src/agents/provisioning';
import { AppModule } from '../src/app.module';
import { loadConfig } from '../src/config';
import { TenantDb } from '../src/db/tenant-db';
import type { ModelProvider, ModelRequest, ModelResult } from '../src/llm/model-provider';
import { CreativePipeline } from '../src/pieces/pipeline';
import { RUN_QUEUE, type RunJob, type RunQueue } from '../src/queue/run-queue';
import { AgentRunner } from '../src/runs/agent-runner';
import { appPool, appUrl, ownerUrl, resetDatabase } from './helpers';

class FakeProvider implements ModelProvider {
  requests: ModelRequest[] = [];
  fail = false;
  badJson = false;
  async complete(req: ModelRequest): Promise<ModelResult> {
    this.requests.push(req);
    if (this.fail) throw new Error('upstream down');
    if (req.jsonSchema) {
      return { text: this.badJson ? '{"title":"x"}' : JSON.stringify(SCRIPT), model: req.model, stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 50 } };
    }
    const text = req.system.includes('Role: researcher')
      ? 'Hechos: Detroit, 1889 [VERIFICAR]\nTEMA ELEGIDO: Carhartt, del ferrocarril al rap'
      : `salida ${this.requests.length}`;
    return { text, model: req.model, stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 50 } };
  }
}

const visual = (kind: 'text_card' | 'image', extra: Record<string, unknown> = {}) => ({
  kind, proposal: 'Campera Carhartt en un andén', on_screen: '', query: '', images: 1, motion: { type: '', lines: [] }, ...extra,
});
const SCRIPT = {
  title: 'Carhartt: del ferrocarril al rap',
  pillar: 'historias',
  hook: 'La campera de los ferroviarios hoy es moda.',
  hooks: ['La campera de los ferroviarios hoy es moda.', 'Ropa de laburo de 1889.', '¿Cómo llegó al rap?'],
  scenes: [
    { id: 1, text: 'La campera de los ferroviarios hoy es moda.', visual: visual('text_card', { on_screen: 'Carhartt' }) },
    { id: 2, text: 'Nació en Detroit en mil ochocientos ochenta y nueve.', visual: visual('image', { query: 'Carhartt Detroit factory' }) },
    { id: 3, text: 'El rap la adoptó en los noventa.', visual: visual('text_card', { on_screen: 'Noventas' }) },
  ],
  cta: 'Bluemoney Culture. La cultura detrás de lo que vestimos.',
  caption: '¿Tenés una Carhartt?',
  hashtags: ['#BluemoneyCulture'],
  sources: [{ title: 'Carhartt History', url: 'https://www.carhartt.com/history', claim: 'Fundada en 1889' }],
  voice_direction: [{ scene: '1', tag: '[intrigued]' }, { scene: 'cta', tag: '[softly]' }],
};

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
let operatorToken: string;
const queue = new MemoryQueue();
const provider = new FakeProvider();
let runner: AgentRunner;
let pipeline: CreativePipeline;

const as = (org: ProvisionResult, token = org.token) => ({
  get: (p: string) => request(app.getHttpServer()).get(p).set('authorization', `Bearer ${token}`).set('x-organization-id', org.orgId),
  post: (p: string) => request(app.getHttpServer()).post(p).set('authorization', `Bearer ${token}`).set('x-organization-id', org.orgId),
  put: (p: string) => request(app.getHttpServer()).put(p).set('authorization', `Bearer ${token}`).set('x-organization-id', org.orgId),
});

/** Plays the worker: run every queued job and advance its piece, until the queue is empty. */
async function drain(): Promise<number> {
  let n = 0;
  while (queue.jobs.length) {
    const job = queue.jobs.shift()!;
    await runner.execute(job.orgId, job.runId);
    await pipeline.onRunFinished(job.orgId, job.runId);
    n++;
  }
  return n;
}

beforeAll(async () => {
  await resetDatabase();
  ownerPool = new Pool({ connectionString: ownerUrl, max: 2 });
  const ownerDb = new TenantDb(ownerPool);
  const base = { ownerName: 'Founder', monthlyCapUsd: 30 };
  a = await provisionOrganization(ownerDb, ownerPool, { ...base, orgSlug: 'bluemoney', orgName: 'Bluemoney', ownerEmail: 'founder@example.com' });
  b = await provisionOrganization(ownerDb, ownerPool, { ...base, orgSlug: 'cliente-x', orgName: 'Cliente X', ownerEmail: 'otro@example.com' });
  operatorToken = 'bmc_operator-token-for-tests';
  await ownerDb.withTenant(a.orgId, async (c) => {
    const id = (await c.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
    await c.query("INSERT INTO users (id, email, display_name) VALUES ($1, 'op@example.com', 'Operador')", [id]);
    await c.query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'operator')", [a.orgId, id]);
    await c.query("INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, 'test')", [id, hashApiToken(operatorToken)]);
  });
  const config = loadConfig({ DATABASE_URL: appUrl, REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379' });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
    .overrideProvider(RUN_QUEUE).useValue(queue).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  runtimePool = appPool();
  const db = new TenantDb(runtimePool);
  runner = new AgentRunner(db, provider);
  pipeline = new CreativePipeline(db, queue);
});

afterAll(async () => {
  await app?.close();
  await ownerPool?.end();
  await runtimePool?.end();
});

describe('creative pipeline', () => {
  let pieceId: string;

  it('runs research → brief → script → review and stops for a person', async () => {
    const project = a.projects['streetwear-culture']!;
    await as(a).put(`/projects/${project}/brand`).send({ brandProfile: 'Tono documental, vos.', dailyPieces: 1 }).expect(200);
    const res = await as(a, operatorToken).post(`/projects/${project}/pieces`).send({ idempotencyKey: 'piece-0001', notes: 'Algo de workwear' });
    expect(res.status).toBe(202);
    pieceId = res.body.id;
    expect(await drain()).toBe(4);

    const agents = provider.requests.map((r) => /Role: ([a-z ]+)\./.exec(r.system)?.[1]);
    expect(agents).toEqual(['researcher', 'creative director', 'scriptwriter', 'quality control']);
    expect(provider.requests[0]!.prompt).toContain('Tono documental, vos.');
    expect(provider.requests[0]!.webSearchMaxUses).toBe(5); // only research searches the web
    expect(provider.requests.slice(1).every((r) => r.webSearchMaxUses === undefined)).toBe(true);
    expect(provider.requests[2]!.prompt).toContain('salida 2'); // the brief reaches the scriptwriter
    expect(provider.requests[2]!.jsonSchema).toBeDefined(); // the script comes back structured
    expect(provider.requests[2]!.prompt).toContain('Entre 80 y 170 palabras');

    const piece = (await as(a).get(`/pieces/${pieceId}`)).body;
    expect(piece).toMatchObject({ status: 'awaiting_approval', step: 'done', topic: 'Carhartt, del ferrocarril al rap', review: 'salida 4' });
    expect(piece.script).toContain('# Carhartt: del ferrocarril al rap');
    expect(piece.script).toContain('Escena 1 [intrigued]: La campera');
    expect(provider.requests[3]!.prompt).toContain('Escena 2'); // QC reviews the readable script
    expect(piece).not.toHaveProperty('script_json');
    expect(piece.cost_usd).toBeGreaterThan(0);
    expect(piece).not.toHaveProperty('idempotency_key');
    const listed = (await as(a).get('/pieces?status=awaiting_approval')).body;
    expect(listed.map((p: { id: string }) => p.id)).toContain(pieceId);
  });

  it('ignores a duplicate finish signal', async () => {
    const runs = await as(a).get(`/projects/${a.projects['streetwear-culture']}/agent-runs`);
    const before = runs.body.length;
    for (const r of runs.body) await pipeline.onRunFinished(a.orgId, r.id);
    expect(queue.jobs).toHaveLength(0);
    expect((await as(a).get(`/projects/${a.projects['streetwear-culture']}/agent-runs`)).body).toHaveLength(before);
  });

  it('lets only admins decide, and sends requested changes back to the scriptwriter', async () => {
    expect((await as(a, operatorToken).post(`/pieces/${pieceId}/decision`).send({ decision: 'approved' })).status).toBe(403);
    expect((await as(a).post(`/pieces/${pieceId}/decision`).send({ decision: 'changes_requested' })).status).toBe(400);
    await as(a).post(`/pieces/${pieceId}/decision`).send({ decision: 'changes_requested', comment: 'Hook más corto' }).expect(200);
    expect(await drain()).toBe(2); // script again, then review
    const rewrite = provider.requests.at(-2)!;
    expect(rewrite.prompt).toContain('Hook más corto');
    expect(rewrite.prompt).toContain('# Carhartt: del ferrocarril al rap'); // previous script travels as context
    const piece = (await as(a).get(`/pieces/${pieceId}`)).body;
    expect(piece).toMatchObject({ status: 'awaiting_approval', revision: 1 });
    expect(piece.approvals).toHaveLength(1);

    await as(a).post(`/pieces/${pieceId}/decision`).send({ decision: 'approved', comment: 'Va' }).expect(200);
    const approved = (await as(a).get(`/pieces/${pieceId}`)).body;
    expect(approved.status).toBe('approved');
    expect(approved.production).toMatchObject([{ status: 'queued', attempts: 0 }]);
    expect((await as(a).post(`/pieces/${pieceId}/decision`).send({ decision: 'rejected' })).status).toBe(409);
  });

  it('hides pieces from other organizations', async () => {
    expect((await as(b).get(`/pieces/${pieceId}`)).status).toBe(404);
    expect((await as(b).post(`/pieces/${pieceId}/decision`).send({ decision: 'approved' })).status).toBe(404);
  });

  it('creates the daily pieces once per date', async () => {
    const first = await as(a, operatorToken).post('/pieces/daily').send({ date: '2026-12-13' });
    expect(first.status).toBe(200);
    expect(first.body).toHaveLength(5);
    expect(first.body.every((p: { created: boolean }) => p.created)).toBe(true);
    const again = await as(a, operatorToken).post('/pieces/daily').send({ date: '2026-12-13' });
    expect(again.body.every((p: { created: boolean }) => !p.created)).toBe(true);
    expect(queue.jobs).toHaveLength(5);
    queue.jobs = [];
  });

  it('marks the piece when a step fails or the budget is out', async () => {
    provider.fail = true;
    const project = a.projects['brand-stories']!;
    const failed = await as(a).post(`/projects/${project}/pieces`).send({ idempotencyKey: 'piece-fail-1', topic: 'Levi’s 501' });
    await drain();
    provider.fail = false;
    expect((await as(a).get(`/pieces/${failed.body.id}`)).body).toMatchObject({ status: 'failed', step: 'research' });

    const month = new Date().toISOString().slice(0, 7);
    await as(a).put(`/projects/${project}/budget`).send({ month, capUsd: 0 }).expect(200);
    const blocked = await as(a).post(`/projects/${project}/pieces`).send({ idempotencyKey: 'piece-budget-1', topic: 'Lee' });
    await drain();
    const piece = (await as(a).get(`/pieces/${blocked.body.id}`)).body;
    expect(piece.status).toBe('blocked_budget');
    expect(piece.error).toMatch(/presupuesto/);
  });
});

describe('production bridge', () => {
  it('hands the approved script to the GOS worker exactly once and records the outcome', async () => {
    const claim = await as(a, operatorToken).post('/production/claim').send({ worker: 'gos-pc' });
    expect(claim.status).toBe(200);
    expect(claim.body).toMatchObject({ brand: 'bluemoney', approvedBy: 'Founder', topic: 'Carhartt, del ferrocarril al rap' });
    expect(claim.body.script).toMatchObject({
      content_id: '', pillar: 'historias',
      voice_direction: { '1': '[intrigued]', cta: '[softly]' },
    });
    expect(claim.body.script.scenes[0].visual.motion).toEqual({});
    expect((await as(a, operatorToken).post('/production/claim').send({ worker: 'gos-pc' })).status).toBe(204);
    expect((await as(b).post('/production/claim').send({ worker: 'x' })).status).toBe(204);

    await as(a, operatorToken).post(`/production/${claim.body.id}/result`)
      .send({ status: 'qa_passed', gosContentId: 'bluemoney-20261212-carhartt', result: { duration: 41.2 } }).expect(200);
    expect((await as(a, operatorToken).post(`/production/${claim.body.id}/result`).send({ status: 'failed' })).status).toBe(409);
    const piece = (await as(a).get(`/pieces/${claim.body.contentPieceId}`)).body;
    expect(piece.production[0]).toMatchObject({ status: 'qa_passed', gos_content_id: 'bluemoney-20261212-carhartt', attempts: 1 });
  });

  it('requeues a claim the worker abandoned, and keeps one job per approval', async () => {
    const ownerDb = new TenantDb(ownerPool);
    await ownerDb.withTenant(a.orgId, (c) => c.query(
      "UPDATE production_jobs SET status = 'claimed', result = NULL, claimed_at = now() - interval '4 hours'",
    ));
    const again = await as(a, operatorToken).post('/production/claim').send({ worker: 'gos-vps' });
    expect(again.status).toBe(200);
    const piece = (await as(a).get(`/pieces/${again.body.contentPieceId}`)).body;
    expect(piece.production).toHaveLength(1);
    expect(piece.production[0]).toMatchObject({ status: 'claimed', attempts: 2 });
    const dup = await ownerDb.withTenant(a.orgId, (c) => c.query(
      `INSERT INTO production_jobs (organization_id, project_id, content_piece_id, approval_id, gos_brand, script_json, approved_by_name)
       SELECT organization_id, project_id, content_piece_id, approval_id, gos_brand, script_json, approved_by_name FROM production_jobs
       ON CONFLICT (approval_id) DO NOTHING`,
    ));
    expect(dup.rowCount).toBe(0);
  });

  it('fails the piece when the script is not in the expected format', async () => {
    provider.badJson = true;
    const res = await as(a).post(`/projects/${a.projects['football-culture']}/pieces`).send({ idempotencyKey: 'piece-badjson', topic: 'Umbro' });
    await drain();
    provider.badJson = false;
    expect((await as(a).get(`/pieces/${res.body.id}`)).body).toMatchObject({ status: 'failed', step: 'script', error: 'El guion no vino en el formato esperado' });
  });
});

describe('approval panel', () => {
  it('serves the page and script with a strict CSP', async () => {
    const page = await request(app.getHttpServer()).get('/panel');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(page.text).toContain('/panel/app.js');
    const js = await request(app.getHttpServer()).get('/panel/app.js');
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(js.text).not.toContain('innerHTML');
  });
});

describe('single-PC mode', () => {
  it('runs queued pieces from PostgreSQL without Redis', async () => {
    const { startDbWorker } = await import('../src/queue/db-worker');
    const { DbRunQueue } = await import('../src/queue/run-queue');
    const db = new TenantDb(runtimePool);
    const localPipeline = new CreativePipeline(db, new DbRunQueue());
    const created = await localPipeline.create(a.orgId, a.userId, a.projects['bluemoney']!, { idempotencyKey: 'local-0001', topic: 'Kappa' });
    const stop = startDbWorker(db, runner, a.orgId, (o, r) => localPipeline.onRunFinished(o, r), 50);
    try {
      for (let i = 0; i < 100; i++) {
        const piece = (await as(a).get(`/pieces/${created.piece.id}`)).body;
        if (piece.status !== 'in_progress') break;
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      await stop();
    }
    expect((await as(a).get(`/pieces/${created.piece.id}`)).body.status).toBe('awaiting_approval');
  });

  it('boots without REDIS_URL in db mode and requires it otherwise', () => {
    expect(loadConfig({ DATABASE_URL: appUrl, QUEUE_DRIVER: 'db' }).QUEUE_DRIVER).toBe('db');
    expect(() => loadConfig({ DATABASE_URL: appUrl })).toThrow(/REDIS_URL/);
  });
});
