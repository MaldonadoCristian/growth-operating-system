import { Pool } from 'pg';
import { loadConfig } from './config';
import { TenantDb } from './db/tenant-db';
import { AnthropicProvider } from './llm/anthropic-provider';
import { startRunWorker } from './queue/run-queue';
import { AgentRunner } from './runs/agent-runner';

/** Agent-run worker. Claude credentials: ANTHROPIC_API_KEY, or a profile from `ant auth login`. */
async function main(): Promise<void> {
  const config = loadConfig();
  const pool = new Pool({ connectionString: config.DATABASE_URL, max: 5 });
  const runner = new AgentRunner(new TenantDb(pool), new AnthropicProvider());
  const worker = startRunWorker(config.REDIS_URL, runner, config.WORKER_CONCURRENCY);
  worker.on('failed', (job, err) => console.error(`job ${job?.id} failed: ${err.name}`));
  const stop = async () => {
    await worker.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  console.log('agent-runs worker started');
}

void main();
