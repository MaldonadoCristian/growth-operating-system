import { Queue, Worker, type Job } from 'bullmq';
import type { AgentRunner } from '../runs/agent-runner';

export const RUN_QUEUE = Symbol('RUN_QUEUE');
export const AGENT_RUNS_QUEUE = 'agent-runs';

export interface RunJob {
  orgId: string;
  runId: string;
}

export interface RunQueue {
  enqueue(job: RunJob): Promise<void>;
  close(): Promise<void>;
}

/** db mode: a run is already 'queued' in PostgreSQL; the in-process worker picks it up. */
export class DbRunQueue implements RunQueue {
  async enqueue(): Promise<void> {}
  async close(): Promise<void> {}
}

/** jobId = run id: BullMQ ignores a second add for the same run. */
export class BullRunQueue implements RunQueue {
  private readonly queue: Queue<RunJob>;

  constructor(redisUrl: string) {
    this.queue = new Queue<RunJob>(AGENT_RUNS_QUEUE, { connection: { url: redisUrl, maxRetriesPerRequest: null } });
  }

  async enqueue(job: RunJob): Promise<void> {
    await this.queue.add('run', job, {
      jobId: job.runId,
      removeOnComplete: { age: 7 * 24 * 3600 },
      removeOnFail: { age: 30 * 24 * 3600 },
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

/**
 * The runner records failures on the run itself, so jobs are not retried by
 * BullMQ: a retry would be skipped anyway because the run is no longer queued.
 */
export function startRunWorker(
  redisUrl: string,
  runner: AgentRunner,
  concurrency = 2,
  onFinished?: (orgId: string, runId: string) => Promise<void>,
): Worker<RunJob> {
  return new Worker<RunJob>(
    AGENT_RUNS_QUEUE,
    async (job: Job<RunJob>) => {
      const outcome = await runner.execute(job.data.orgId, job.data.runId);
      await onFinished?.(job.data.orgId, job.data.runId);
      return outcome;
    },
    { connection: { url: redisUrl, maxRetriesPerRequest: null }, concurrency },
  );
}
