import { Inject, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { AgentsController } from './agents/agents.controller';
import { AuthGuard } from './auth/auth';
import { APP_CONFIG, type AppConfig } from './config';
import { TenantDb } from './db/tenant-db';
import { HealthController } from './health/health.controller';
import { InventoryController } from './inventory/inventory.controller';
import { SalesController } from './inventory/sales.controller';
import { PanelController } from './panel/panel.controller';
import { PiecesController } from './pieces/pieces.controller';
import { CreativePipeline } from './pieces/pipeline';
import { CREATIVE_PIPELINE } from './pieces/tokens';
import { ProductionController } from './production/production.controller';
import { ProjectsController } from './projects/projects.controller';
import { BullRunQueue, DbRunQueue, RUN_QUEUE, type RunQueue } from './queue/run-queue';
import { RunsController } from './runs/runs.controller';
import { PG_POOL, REDIS, TENANT_DB } from './tokens';

@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis | null,
    @Inject(RUN_QUEUE) private readonly queue: RunQueue,
  ) {}

  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, ProjectsController, AgentsController, RunsController, PiecesController, PanelController, ProductionController,
        InventoryController, SalesController],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: PG_POOL, useFactory: () => new Pool({ connectionString: config.DATABASE_URL, max: 10 }) },
        { provide: TENANT_DB, inject: [PG_POOL], useFactory: (pool: Pool) => new TenantDb(pool) },
        {
          provide: REDIS,
          useFactory: () =>
            config.QUEUE_DRIVER === 'bullmq' ? new Redis(config.REDIS_URL!, { lazyConnect: false, maxRetriesPerRequest: 2 }) : null,
        },
        {
          provide: RUN_QUEUE,
          useFactory: () => (config.QUEUE_DRIVER === 'bullmq' ? new BullRunQueue(config.REDIS_URL!) : new DbRunQueue()),
        },
        {
          provide: CREATIVE_PIPELINE, inject: [TENANT_DB, RUN_QUEUE],
          useFactory: (db: TenantDb, queue: RunQueue) => new CreativePipeline(db, queue),
        },
        { provide: AuthGuard, inject: [TENANT_DB], useFactory: (db: TenantDb) => new AuthGuard(db) },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.queue.close(), this.pool.end(), this.redis?.quit()]);
  }
}
