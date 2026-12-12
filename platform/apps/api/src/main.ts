import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { AppModule } from './app.module';
import { loadConfig } from './config';
import { TenantDb } from './db/tenant-db';
import { AnthropicProvider } from './llm/anthropic-provider';
import { CreativePipeline } from './pieces/pipeline';
import { startDbWorker } from './queue/db-worker';
import { DbRunQueue } from './queue/run-queue';
import { AgentRunner } from './runs/agent-runner';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule.forRoot(config));
  app.enableShutdownHooks();
  await app.listen(config.PORT, config.HOST);
  console.log(`Bluemoney Creative OS: http://${config.HOST === '0.0.0.0' ? 'localhost' : config.HOST}:${config.PORT}/panel`);

  if (config.QUEUE_DRIVER === 'db' && config.LOCAL_WORKER_ORG_ID) {
    // One-PC mode: agents run inside this process. Claude credentials: ANTHROPIC_API_KEY.
    const pool = new Pool({ connectionString: config.DATABASE_URL, max: 3 });
    const db = new TenantDb(pool);
    const pipeline = new CreativePipeline(db, new DbRunQueue());
    const stop = startDbWorker(db, new AgentRunner(db, new AnthropicProvider()), config.LOCAL_WORKER_ORG_ID, (o, r) => pipeline.onRunFinished(o, r));
    console.log('Agentes trabajando en esta PC.');
    const shutdown = async () => {
      await stop();
      await pool.end();
      await app.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }
}

void bootstrap();
