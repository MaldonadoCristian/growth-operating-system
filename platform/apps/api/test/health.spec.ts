import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { loadConfig } from '../src/config';
import { appUrl, resetDatabase } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  await resetDatabase();
  const config = loadConfig({ DATABASE_URL: appUrl, REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379' });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] }).compile();
  app = moduleRef.createNestApplication();
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe('GET /health', () => {
  it('reports database and redis status', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'ok', redis: 'ok' });
  });
});

describe('config', () => {
  it('fails fast without naming secret values', () => {
    expect(() => loadConfig({ DATABASE_URL: 'postgres://u:supersecret@h/db' })).toThrow(/REDIS_URL/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://u:supersecret@h/db' })).not.toThrow(/supersecret/);
  });
});
