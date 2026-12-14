import {
  Body, ConflictException, Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { recordAudit } from '../audit/audit-log';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';

const Ars = z.number().finite().nonnegative().max(1_000_000_000).multipleOf(0.01);
const PositiveArs = Ars.positive();

const CreateBale = z.object({
  code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/).optional(),
  supplier: z.string().min(1).max(200).optional(),
  description: z.string().max(500).default(''),
  purchasedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  costArs: Ars,
  declaredUnits: z.number().int().positive().max(5000).optional(),
  status: z.enum(['ordered', 'received', 'sorted', 'closed']).default('received'),
  notes: z.string().max(2000).default(''),
});

const BaleCost = z.object({
  kind: z.enum(['freight', 'conditioning', 'photography', 'publishing', 'adjustment', 'other']),
  amountArs: z.number().finite().multipleOf(0.01).refine((v) => v !== 0, 'must not be 0'),
  note: z.string().max(500).default(''),
});

const ItemFields = {
  line: z.string().regex(/^[a-z][a-z0-9_-]{1,40}$/).default('otra'),
  category: z.string().min(1).max(80),
  brand: z.string().max(80).default(''),
  size: z.string().max(20).default(''),
  condition: z.enum(['new_with_tags', 'like_new', 'very_good', 'good', 'fair']),
  quality: z.enum(['A+', 'A', 'B', 'C']).default('B'),
  demand: z.enum(['alta', 'media', 'baja']).optional(),
  exclusive: z.boolean().default(false),
  description: z.string().max(2000).default(''),
  location: z.string().max(80).default(''),
};

const CreateItems = z.object({
  baleId: z.string().uuid().optional(),
  /** Costo de una prenda suelta o propia; las prendas de fardo lo heredan del prorrateo. */
  unitCostArs: Ars.optional(),
  items: z.array(z.object({
    ...ItemFields,
    sku: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/).optional(),
    /** Solo admin u owner (fijar precio es nivel 3). Con precio, la prenda puede entrar directo como disponible. */
    listPriceArs: PositiveArs.optional(),
    status: z.enum(['in_preparation', 'available', 'discarded']).default('in_preparation'),
  }))
    .min(1).max(200),
}).refine((v) => !(v.baleId && v.unitCostArs !== undefined), 'unitCostArs is only for items without a bale');

const SetStatus = z.object({
  status: z.enum(['in_preparation', 'available', 'discarded']),
  reason: z.string().max(300).default(''),
  published: z.boolean().optional(),
});

const SetPrice = z.object({ listPriceArs: PositiveArs });

const ListItems = z.object({
  status: z.enum(['in_preparation', 'available', 'reserved', 'sold', 'discarded']).optional(),
  baleId: z.string().uuid().optional(),
  q: z.string().max(80).optional(),
});

export function actorOf(auth: AuthContext): string {
  return `human:${auth.userId}`;
}

/** Context for the triggers that write item_movements: who, why and which sale. */
export async function setActor(c: PoolClient, actor: string, reason = '', saleId = ''): Promise<void> {
  await c.query(
    "SELECT set_config('app.actor', $1, true), set_config('app.reason', $2, true), set_config('app.sale_id', $3, true)",
    [actor, reason, saleId],
  );
}

@Controller('inventory')
@UseGuards(AuthGuard)
export class InventoryController {
  constructor(@Inject(TENANT_DB) private readonly db: TenantDb) {}

  @Post('bales')
  async createBale(@Auth() auth: AuthContext, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(CreateBale, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      let supplierId: string | null = null;
      if (dto.supplier) {
        supplierId = (await c.query<{ id: string }>(
          `INSERT INTO suppliers (organization_id, name) VALUES (app.current_org(), $1)
           ON CONFLICT (organization_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [dto.supplier],
        )).rows[0]!.id;
      }
      const code = dto.code ?? (await c.query<{ code: string }>("SELECT app.next_code('bale', 'F-', 4) AS code")).rows[0]!.code;
      const { rows } = await c.query(
        `INSERT INTO bales (organization_id, code, supplier_id, description, purchased_on, cost_ars, declared_units, status, notes, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, code, purchased_on::text, cost_ars, declared_units, status`,
        [code, supplierId, dto.description, dto.purchasedOn, dto.costArs, dto.declaredUnits ?? null, dto.status, dto.notes, actorOf(auth)],
      );
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'inventory.bale_created',
        targetType: 'bale', targetId: rows[0].id, payload: { code, cost_ars: dto.costArs },
      });
      return rows[0];
    });
  }

  @Get('bales')
  async listBales(@Auth() auth: AuthContext) {
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query('SELECT * FROM bale_profitability ORDER BY purchased_on DESC, code DESC')).rows,
    );
  }

  @Get('bales/:id')
  async bale(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(auth.orgId, async (c) => {
      const p = await c.query('SELECT * FROM bale_profitability WHERE bale_id = $1', [id]);
      if (!p.rowCount) throw new NotFoundException('Bale not found');
      const costs = await c.query(
        'SELECT kind, amount_ars, note, created_by, created_at FROM bale_costs WHERE bale_id = $1 ORDER BY id', [id],
      );
      return { ...p.rows[0], costs: costs.rows };
    });
  }

  @Post('bales/:id/costs')
  async addBaleCost(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(BaleCost, body);
    // Un ajuste corrige costos ya cargados (puede ser negativo): solo admin u owner.
    if (dto.kind === 'adjustment') requireRole(auth, 'admin');
    return this.db.withTenant(auth.orgId, async (c) => {
      const bale = await c.query('SELECT 1 FROM bales WHERE id = $1', [id]);
      if (!bale.rowCount) throw new NotFoundException('Bale not found');
      const { rows } = await c.query(
        `INSERT INTO bale_costs (organization_id, bale_id, kind, amount_ars, note, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5) RETURNING id, kind, amount_ars, note`,
        [id, dto.kind, dto.amountArs, dto.note, actorOf(auth)],
      );
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'inventory.bale_cost_added',
        targetType: 'bale', targetId: id, payload: { kind: dto.kind, amount_ars: dto.amountArs },
      });
      return rows[0];
    });
  }

  /** Alta de prendas (de un fardo o sueltas). Entran en preparación y sin precio. */
  @Post('items')
  async createItems(@Auth() auth: AuthContext, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(CreateItems, body);
    if (dto.items.some((i) => i.listPriceArs !== undefined)) requireRole(auth, 'admin');
    const unpriced = dto.items.find((i) => i.status === 'available' && i.listPriceArs === undefined);
    if (unpriced) throw new ConflictException('An item cannot be available without a list price');
    return this.db.withTenant(auth.orgId, async (c) => {
      if (dto.baleId) {
        const bale = await c.query<{ code: string }>('SELECT code FROM bales WHERE id = $1', [dto.baleId]);
        if (!bale.rowCount) throw new NotFoundException('Bale not found');
      }
      await setActor(c, actorOf(auth), 'alta');
      const created = [];
      for (const it of dto.items) {
        const sku = it.sku ?? (await c.query<{ code: string }>("SELECT app.next_code('item', 'BM-', 5) AS code")).rows[0]!.code;
        const { rows } = await c.query(
          `INSERT INTO items (organization_id, sku, bale_id, line, category, brand, size, condition, quality, demand,
                              exclusive, description, location, unit_cost_ars, list_price_ars, status, created_by)
           VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
           RETURNING id, sku, bale_id, line, category, brand, size, condition, quality, list_price_ars, status`,
          [sku, dto.baleId ?? null, it.line, it.category, it.brand, it.size, it.condition, it.quality, it.demand ?? null,
           it.exclusive, it.description, it.location, dto.unitCostArs ?? null, it.listPriceArs ?? null, it.status, actorOf(auth)],
        );
        if (it.listPriceArs !== undefined) {
          await c.query(
            `INSERT INTO item_price_changes (organization_id, item_id, old_price_ars, new_price_ars, actor)
             VALUES (app.current_org(), $1, NULL, $2, $3)`,
            [rows[0].id, it.listPriceArs, actorOf(auth)],
          );
        }
        created.push(rows[0]);
      }
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'inventory.items_created',
        ...(dto.baleId ? { targetType: 'bale', targetId: dto.baleId } : {}),
        payload: { count: created.length, skus: created.map((r) => r.sku) },
      });
      return created;
    });
  }

  @Get('items')
  async listItems(@Auth() auth: AuthContext, @Query() query: unknown) {
    const f = parseBody(ListItems, query);
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(
        `SELECT i.id, i.sku, b.code AS bale_code, i.line, i.category, i.brand, i.size, i.condition, i.quality,
                i.list_price_ars, i.status, i.location, i.published_at, i.updated_at
         FROM items i LEFT JOIN bales b ON b.id = i.bale_id
         WHERE ($1::item_status IS NULL OR i.status = $1)
           AND ($2::uuid IS NULL OR i.bale_id = $2)
           AND ($3::text IS NULL OR i.sku ILIKE '%' || $3 || '%' OR i.brand ILIKE '%' || $3 || '%' OR i.category ILIKE '%' || $3 || '%')
         ORDER BY i.created_at DESC LIMIT 500`,
        [f.status ?? null, f.baleId ?? null, f.q ?? null],
      )).rows,
    );
  }

  /** Ficha completa de una prenda por SKU, con costo prorrateado e historial. */
  @Get('items/:sku')
  async item(@Auth() auth: AuthContext, @Param('sku') sku: string) {
    return this.db.withTenant(auth.orgId, async (c) => {
      const { rows } = await c.query(
        `SELECT i.*, b.code AS bale_code,
                COALESCE(i.unit_cost_ars, p.cost_per_sellable_item_ars) AS cost_ars
         FROM items i
         LEFT JOIN bales b ON b.id = i.bale_id
         LEFT JOIN bale_profitability p ON p.bale_id = i.bale_id
         WHERE i.sku = $1`,
        [sku],
      );
      if (!rows[0]) throw new NotFoundException('Item not found');
      const id = rows[0].id as string;
      const movements = await c.query(
        `SELECT m.from_status, m.to_status, s.code AS sale_code, m.reason, m.actor, m.occurred_at
         FROM item_movements m LEFT JOIN sales s ON s.id = m.sale_id
         WHERE m.item_id = $1 ORDER BY m.id`, [id],
      );
      const prices = await c.query(
        'SELECT old_price_ars, new_price_ars, actor, occurred_at FROM item_price_changes WHERE item_id = $1 ORDER BY id', [id],
      );
      return { ...rows[0], movements: movements.rows, price_changes: prices.rows };
    });
  }

  /** Estados manuales: preparación, disponible, descartada. Reservar y vender solo pasa por /sales. */
  @Put('items/:id/status')
  async setStatus(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(SetStatus, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      await setActor(c, actorOf(auth), dto.reason);
      const { rows, rowCount } = await c.query(
        `UPDATE items SET status = $2,
                published_at = CASE WHEN $3::boolean IS NULL THEN published_at
                                    WHEN $3 THEN COALESCE(published_at, now()) ELSE NULL END
         WHERE id = $1 AND status IN ('in_preparation', 'available', 'discarded')
         RETURNING id, sku, status, published_at`,
        [id, dto.status, dto.published ?? null],
      );
      if (!rowCount) {
        const exists = await c.query<{ status: string }>('SELECT status FROM items WHERE id = $1', [id]);
        if (!exists.rowCount) throw new NotFoundException('Item not found');
        throw new ConflictException(`Item is ${exists.rows[0]!.status}; reserved and sold items change only through their sale`);
      }
      return rows[0];
    });
  }

  /** Precio de lista: nivel 3, solo admin u owner. Queda en item_price_changes. */
  @Put('items/:id/price')
  async setPrice(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'admin');
    const dto = parseBody(SetPrice, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const cur = await c.query<{ list_price_ars: string | null; status: string }>(
        'SELECT list_price_ars, status FROM items WHERE id = $1 FOR UPDATE', [id],
      );
      if (!cur.rowCount) throw new NotFoundException('Item not found');
      if (cur.rows[0]!.status === 'sold') throw new ConflictException('Item already sold');
      await c.query('UPDATE items SET list_price_ars = $2 WHERE id = $1', [id, dto.listPriceArs]);
      await c.query(
        `INSERT INTO item_price_changes (organization_id, item_id, old_price_ars, new_price_ars, actor)
         VALUES (app.current_org(), $1, $2, $3, $4)`,
        [id, cur.rows[0]!.list_price_ars, dto.listPriceArs, actorOf(auth)],
      );
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'inventory.price_set', targetType: 'item', targetId: id,
        payload: { old: cur.rows[0]!.list_price_ars, new: dto.listPriceArs },
      });
      return { id, list_price_ars: dto.listPriceArs.toFixed(2) };
    });
  }

  /** Foto del stock: cantidades por estado y valor al costo y a precio de lista. */
  @Get('summary')
  async summary(@Auth() auth: AuthContext) {
    return this.db.withTenant(auth.orgId, async (c) => {
      const { rows } = await c.query(
        `SELECT i.status, count(*)::int AS items,
                COALESCE(SUM(COALESCE(i.unit_cost_ars, p.cost_per_sellable_item_ars)), 0) AS cost_value_ars,
                COALESCE(SUM(i.list_price_ars), 0) AS list_value_ars
         FROM items i LEFT JOIN bale_profitability p ON p.bale_id = i.bale_id
         GROUP BY i.status ORDER BY i.status`,
      );
      const stale = await c.query(
        `SELECT count(*)::int AS n FROM items
         WHERE status = 'available' AND updated_at < now() - interval '30 days'`,
      );
      return { by_status: rows, available_without_movement_30d: stale.rows[0]!.n };
    });
  }
}
