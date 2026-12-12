import type { TenantDb } from '../db/tenant-db';
import type { AgentRunner } from '../runs/agent-runner';

/**
 * Single-PC mode (QUEUE_DRIVER=db): polls PostgreSQL for queued runs of one
 * organization and runs them one by one. The runner's claim (queued → running
 * under a row lock) keeps a run from executing twice.
 */
export function startDbWorker(
  db: TenantDb,
  runner: AgentRunner,
  orgId: string,
  onFinished: (orgId: string, runId: string) => Promise<void>,
  intervalMs = 3000,
): () => Promise<void> {
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  const tick = async (): Promise<void> => {
    while (!stopped) {
      const ids = await db.withTenant(orgId, async (c) =>
        (await c.query<{ id: string }>("SELECT id FROM agent_runs WHERE status = 'queued' ORDER BY created_at LIMIT 10")).rows,
      ).catch(() => []);
      for (const { id } of ids) {
        if (stopped) break;
        try {
          await runner.execute(orgId, id);
          await onFinished(orgId, id);
        } catch (error) {
          console.error(`run ${id}: ${error instanceof Error ? error.name : 'error'}`);
        }
      }
      if (ids.length === 0) await new Promise((r) => setTimeout(r, intervalMs));
    }
  };
  current = tick();
  return async () => {
    stopped = true;
    await current;
  };
}
