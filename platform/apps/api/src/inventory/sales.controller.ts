import {
  Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { recordAudit } from '../audit/audit-log';
import { Auth, AuthGuard, requireRole, type AuthContext } from '../auth/auth';
import { TenantDb } from '../db/tenant-db';
import { TENANT_DB } from '../tokens';
import { parseBody } from '../validation';
import { actorOf, setActor } from './inventory.controller';

const Ars = z.number().finite().nonnegative().max(1_000_000_000).multipleOf(0.01);
const Key = z.string().min(8).max(200);

const CreateSale = z.object({
  idempotencyKey: Key,
  channel: z.enum(['instagram', 'whatsapp', 'presencial', 'web', 'otro']),
  customer: z.object({
    name: z.string().min(1).max(200),
    instagram: z.string().regex(/^@?[A-Za-z0-9._]{1,30}$/).optional(),
    phone: z.string().regex(/^\+?[0-9 ()-]{6,20}$/).optional(),
    email: z.string().email().optional(),
  }).optional(),
  items: z.array(z.object({ sku: z.string().min(2).max(40), priceArs: Ars.positive().optional() })).min(1).max(50),
  discountArs: Ars.default(0),
  shippingChargedArs: Ars.default(0),
  needsShipping: z.boolean().default(false),
  reserveHours: z.number().int().min(1).max(168).default(24),
  notes: z.string().max(1000).default(''),
});

const AddPayment = z.object({
  idempotencyKey: Key,
  amountArs: Ars.positive(),
  method: z.enum(['efectivo', 'transferencia', 'mercadopago', 'tarjeta', 'otro']),
  receivedAt: z.string().datetime({ offset: true }).optional(),
});

const Cancel = z.object({ reason: z.string().min(3).max(300) });
const Shipping = z.object({ status: z.enum(['pending', 'shipped', 'delivered']) });
const ListSales = z.object({ status: z.enum(['pending_payment', 'paid', 'cancelled']).optional() });

const SALE_COLUMNS = `s.id, s.code, s.channel, s.status, s.items_total_ars, s.discount_ars, s.shipping_charged_ars,
  s.total_ars, s.shipping, s.reserved_until, s.created_at, s.paid_at, s.cancelled_at, s.cancel_reason,
  c.name AS customer_name, c.instagram AS customer_instagram,
  COALESCE((SELECT SUM(p.amount_ars) FROM payments p WHERE p.sale_id = s.id), 0) AS paid_ars`;

async function loadSale(c: PoolClient, id: string) {
  const { rows } = await c.query(
    `SELECT ${SALE_COLUMNS} FROM sales s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = $1`, [id],
  );
  if (!rows[0]) throw new NotFoundException('Sale not found');
  const items = await c.query(
    `SELECT i.sku, i.category, i.brand, i.size, si.price_ars, si.active, i.status
     FROM sale_items si JOIN items i ON i.id = si.item_id WHERE si.sale_id = $1 ORDER BY i.sku`, [id],
  );
  const payments = await c.query(
    'SELECT amount_ars, method, received_at, created_by FROM payments WHERE sale_id = $1 ORDER BY id', [id],
  );
  return { ...rows[0], items: items.rows, payments: payments.rows };
}

/** Libera las prendas de una venta no cobrada y la marca cancelada. */
async function cancelSale(c: PoolClient, saleId: string, actor: string, reason: string): Promise<void> {
  await setActor(c, actor, reason, saleId);
  await c.query('UPDATE sale_items SET active = false WHERE sale_id = $1 AND active', [saleId]);
  await c.query(
    `UPDATE items SET status = 'available'
     WHERE status = 'reserved' AND id IN (SELECT item_id FROM sale_items WHERE sale_id = $1)`, [saleId],
  );
  await c.query(
    "UPDATE sales SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2 WHERE id = $1", [saleId, reason],
  );
}

@Controller('sales')
@UseGuards(AuthGuard)
export class SalesController {
  constructor(@Inject(TENANT_DB) private readonly db: TenantDb) {}

  /**
   * Crea la venta y reserva sus prendas en la misma transacción. Si alguna prenda no está
   * disponible no se reserva ninguna (409). Repetir el pedido con la misma clave devuelve la misma venta.
   */
  @Post()
  async create(@Auth() auth: AuthContext, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(CreateSale, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const existing = await c.query<{ id: string }>('SELECT id FROM sales WHERE idempotency_key = $1', [dto.idempotencyKey]);
      if (existing.rowCount) return loadSale(c, existing.rows[0]!.id);

      const skus = dto.items.map((i) => i.sku);
      if (new Set(skus).size !== skus.length) throw new ConflictException('An item appears twice in the sale');
      const found = await c.query<{ id: string; sku: string; status: string; list_price_ars: string | null }>(
        'SELECT id, sku, status, list_price_ars FROM items WHERE sku = ANY($1) ORDER BY id FOR UPDATE', [skus],
      );
      const bySku = new Map(found.rows.map((r) => [r.sku, r]));
      const missing = skus.filter((s) => !bySku.has(s));
      if (missing.length) throw new NotFoundException(`Unknown items: ${missing.join(', ')}`);
      const unavailable = found.rows.filter((r) => r.status !== 'available');
      if (unavailable.length) {
        throw new ConflictException(`Not available: ${unavailable.map((r) => `${r.sku} (${r.status})`).join(', ')}`);
      }
      const lines = dto.items.map((i) => {
        const row = bySku.get(i.sku)!;
        const list = Number(row.list_price_ars);
        const price = i.priceArs ?? list;
        return { id: row.id, sku: i.sku, price, overridden: i.priceArs !== undefined && i.priceArs !== list };
      });
      // Vender por debajo o por encima del precio de lista es un cambio de precio: nivel 3.
      if (lines.some((l) => l.overridden) || dto.discountArs > 0) requireRole(auth, 'admin');
      const itemsTotal = Math.round(lines.reduce((s, l) => s + l.price * 100, 0)) / 100;
      if (dto.discountArs > itemsTotal) throw new ConflictException('Discount exceeds the items total');

      let customerId: string | null = null;
      if (dto.customer) {
        const cu = dto.customer;
        const instagram = cu.instagram ? (cu.instagram.startsWith('@') ? cu.instagram : `@${cu.instagram}`) : null;
        const prior = instagram
          ? await c.query<{ id: string }>('SELECT id FROM customers WHERE lower(instagram) = lower($1)', [instagram])
          : { rowCount: 0, rows: [] as { id: string }[] };
        customerId = prior.rowCount
          ? prior.rows[0]!.id
          : (await c.query<{ id: string }>(
            `INSERT INTO customers (organization_id, name, instagram, phone, email)
             VALUES (app.current_org(), $1, $2, $3, $4) RETURNING id`,
            [cu.name, instagram, cu.phone ?? null, cu.email ?? null],
          )).rows[0]!.id;
      }

      const code = (await c.query<{ code: string }>("SELECT app.next_code('sale', 'V-', 5) AS code")).rows[0]!.code;
      const sale = await c.query<{ id: string }>(
        `INSERT INTO sales (organization_id, code, idempotency_key, customer_id, channel, items_total_ars, discount_ars,
                            shipping_charged_ars, shipping, reserved_until, notes, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(hours => $9), $10, $11)
         RETURNING id`,
        [code, dto.idempotencyKey, customerId, dto.channel, itemsTotal, dto.discountArs, dto.shippingChargedArs,
         dto.needsShipping ? 'pending' : 'not_required', dto.reserveHours, dto.notes, actorOf(auth)],
      );
      const saleId = sale.rows[0]!.id;
      for (const l of lines) {
        await c.query(
          'INSERT INTO sale_items (sale_id, organization_id, item_id, price_ars) VALUES ($1, app.current_org(), $2, $3)',
          [saleId, l.id, l.price],
        );
      }
      await setActor(c, actorOf(auth), 'reserva', saleId);
      await c.query("UPDATE items SET status = 'reserved' WHERE id = ANY($1)", [lines.map((l) => l.id)]);
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'sale.created', targetType: 'sale', targetId: saleId,
        payload: { code, items: skus, total_items_ars: itemsTotal, overridden: lines.filter((l) => l.overridden).map((l) => l.sku) },
      });
      return loadSale(c, saleId);
    });
  }

  @Get()
  async list(@Auth() auth: AuthContext, @Query() query: unknown) {
    const f = parseBody(ListSales, query);
    return this.db.withTenant(auth.orgId, async (c) =>
      (await c.query(
        `SELECT ${SALE_COLUMNS} FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
         WHERE ($1::sale_status IS NULL OR s.status = $1) ORDER BY s.created_at DESC LIMIT 500`,
        [f.status ?? null],
      )).rows,
    );
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withTenant(auth.orgId, (c) => loadSale(c, id));
  }

  /**
   * Registra un cobro. Cuando lo cobrado cubre el total, la venta pasa a pagada y sus prendas a vendidas.
   * No acepta cobrar de más ni cobrar una venta cancelada.
   */
  @Post(':id/payments')
  async pay(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(AddPayment, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const prior = await c.query<{ sale_id: string }>('SELECT sale_id FROM payments WHERE idempotency_key = $1', [dto.idempotencyKey]);
      if (prior.rowCount) {
        if (prior.rows[0]!.sale_id !== id) throw new ConflictException('Idempotency key used for another sale');
        return loadSale(c, id);
      }
      const s = await c.query<{ status: string; total_ars: string }>(
        'SELECT status, total_ars FROM sales WHERE id = $1 FOR UPDATE', [id],
      );
      if (!s.rowCount) throw new NotFoundException('Sale not found');
      if (s.rows[0]!.status !== 'pending_payment') throw new ConflictException(`Sale is ${s.rows[0]!.status}`);
      const paid = Number((await c.query<{ v: string }>(
        'SELECT COALESCE(SUM(amount_ars), 0) AS v FROM payments WHERE sale_id = $1', [id],
      )).rows[0]!.v);
      const total = Number(s.rows[0]!.total_ars);
      const after = Math.round((paid + dto.amountArs) * 100) / 100;
      if (after > total) throw new ConflictException(`Payment exceeds the balance (${(total - paid).toFixed(2)} ARS)`);
      await c.query(
        `INSERT INTO payments (organization_id, sale_id, idempotency_key, amount_ars, method, received_at, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, COALESCE($5::timestamptz, now()), $6)`,
        [id, dto.idempotencyKey, dto.amountArs, dto.method, dto.receivedAt ?? null, actorOf(auth)],
      );
      if (after === total) {
        await setActor(c, actorOf(auth), 'venta cobrada', id);
        await c.query("UPDATE sales SET status = 'paid', paid_at = COALESCE($2::timestamptz, now()) WHERE id = $1",
          [id, dto.receivedAt ?? null]);
        await c.query(
          "UPDATE items SET status = 'sold' WHERE id IN (SELECT item_id FROM sale_items WHERE sale_id = $1 AND active)", [id],
        );
      }
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'sale.payment_recorded', targetType: 'sale', targetId: id,
        payload: { amount_ars: dto.amountArs, method: dto.method, fully_paid: after === total },
      });
      return loadSale(c, id);
    });
  }

  /** Cancela una venta sin cobros y libera las prendas. Con cobros hace falta un flujo de devolución (pendiente). */
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(Cancel, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const s = await c.query<{ status: string }>('SELECT status FROM sales WHERE id = $1 FOR UPDATE', [id]);
      if (!s.rowCount) throw new NotFoundException('Sale not found');
      if (s.rows[0]!.status !== 'pending_payment') throw new ConflictException(`Sale is ${s.rows[0]!.status}`);
      const paid = await c.query('SELECT 1 FROM payments WHERE sale_id = $1 LIMIT 1', [id]);
      if (paid.rowCount) throw new ConflictException('Sale has payments; a refund flow is required');
      await cancelSale(c, id, actorOf(auth), dto.reason);
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'sale.cancelled', targetType: 'sale', targetId: id,
        payload: { reason: dto.reason },
      });
      return loadSale(c, id);
    });
  }

  @Put(':id/shipping')
  async shipping(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireRole(auth, 'operator');
    const dto = parseBody(Shipping, body);
    return this.db.withTenant(auth.orgId, async (c) => {
      const { rowCount } = await c.query(
        "UPDATE sales SET shipping = $2 WHERE id = $1 AND shipping <> 'not_required' AND status = 'paid'", [id, dto.status],
      );
      if (!rowCount) throw new ConflictException('Only paid sales that need shipping can change shipping status');
      await recordAudit(c, {
        actorType: 'human', actorId: auth.userId, action: 'sale.shipping_updated', targetType: 'sale', targetId: id,
        payload: { status: dto.status },
      });
      return loadSale(c, id);
    });
  }

  /** Libera las reservas vencidas sin cobro. Pensado para correr cada hora desde n8n o una tarea programada. */
  @Post('expire-reservations')
  @HttpCode(200)
  async expire(@Auth() auth: AuthContext) {
    requireRole(auth, 'operator');
    return this.db.withTenant(auth.orgId, async (c) => {
      const due = await c.query<{ id: string; code: string }>(
        `SELECT s.id, s.code FROM sales s
         WHERE s.status = 'pending_payment' AND s.reserved_until < now()
           AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.sale_id = s.id)
         ORDER BY s.created_at FOR UPDATE SKIP LOCKED`,
      );
      for (const s of due.rows) {
        await cancelSale(c, s.id, actorOf(auth), 'reserva vencida');
        await recordAudit(c, {
          actorType: 'human', actorId: auth.userId, action: 'sale.reservation_expired', targetType: 'sale', targetId: s.id,
        });
      }
      return { expired: due.rows.map((s) => s.code) };
    });
  }
}
