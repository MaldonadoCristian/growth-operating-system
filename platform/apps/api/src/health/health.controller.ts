import { Controller, Get, HttpException, HttpStatus, Inject } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { TenantDb } from '../db/tenant-db';
import { REDIS, TENANT_DB } from '../tokens';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(TENANT_DB) private readonly db: TenantDb,
    @Inject(REDIS) private readonly redis: Redis | null,
  ) {}

  @Get()
  async check(): Promise<{ status: 'ok'; db: 'ok'; redis: 'ok' | 'not_used' }> {
    const [db, redis] = await Promise.all([
      this.db.ping().catch(() => false),
      this.redis ? this.redis.ping().then((r) => r === 'PONG').catch(() => false) : Promise.resolve(true),
    ]);
    if (!db || !redis) {
      throw new HttpException(
        { status: 'degraded', db: db ? 'ok' : 'down', redis: redis ? 'ok' : 'down' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { status: 'ok', db: 'ok', redis: this.redis ? 'ok' : 'not_used' };
  }
}
