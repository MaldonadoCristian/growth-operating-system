import { z } from 'zod';

const EnvSchema = z
  .object({
    DATABASE_URL: z.string().url(),
    /** bullmq: Redis queue + separate worker (server). db: no Redis, runs are picked from PostgreSQL (one PC). */
    QUEUE_DRIVER: z.enum(['bullmq', 'db']).default('bullmq'),
    REDIS_URL: z.string().url().optional(),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
    /** db mode: run agents inside the API process for this organization. */
    LOCAL_WORKER_ORG_ID: z.string().uuid().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.QUEUE_DRIVER === 'bullmq' && !v.REDIS_URL) {
      ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'required with QUEUE_DRIVER=bullmq' });
    }
  });

export type AppConfig = z.infer<typeof EnvSchema>;

/** Fails fast at boot when a required variable is missing or malformed. Never logs values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment: ${fields}`);
  }
  return parsed.data;
}

export const APP_CONFIG = Symbol('APP_CONFIG');
