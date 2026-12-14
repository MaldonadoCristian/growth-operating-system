import { Pool } from 'pg';
import { loadConfig } from './config';
import { TenantDb } from './db/tenant-db';
import { AnthropicProvider } from './llm/anthropic-provider';
import { CreativePipeline } from './pieces/pipeline';
import { BullRunQueue, startRunWorker } from './queue/run-queue';
import { AgentRunner } from './runs/agent-runner';

/** Agent-run worker. Claude credentials: ANTHROPIC_API_KEY, or a profile from `ant auth login`. */
async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.REDIS_URL) throw new Error('This worker needs REDIS_URL; with QUEUE_DRIVER=db the API runs the agents itself.');
  const pool = new Pool({ connectionString: config.DATABASE_URL, max: 5 });
  const db = new TenantDb(pool);
  const runner = new AgentRunner(db, new AnthropicProvider());
  const queue = new BullRunQueue(config.REDIS_URL);
  const pipeline = new CreativePipeline(db, queue);
  const worker = startRunWorker(config.REDIS_URL, runner, config.WORKER_CONCURRENCY, (org, run) => pipeline.onRunFinished(org, run));
  worker.on('failed', (job, err) => console.error(`job ${job?.id} failed: ${err.name}`));
  const stop = async () => {
    await worker.close();
    await queue.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  console.log('agent-runs worker started');
}

void main();
