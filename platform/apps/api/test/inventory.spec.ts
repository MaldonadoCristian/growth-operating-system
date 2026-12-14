import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { provisionOrganization, type ProvisionResult } from '../src/agents/provisioning';
import { AppModule } from '../src/app.module';
import { hashApiToken } from '../src/auth/api-token';
import { loadConfig } from '../src/config';
import { TenantDb } from '../src/db/tenant-db';
import { RUN_QUEUE, type RunQueue } from '../src/queue/run-queue';
import { appPool, appUrl, ownerUrl, resetDatabase } from './helpers';

class NoQueue implements RunQueue {
  async enqueue() {}
  async close() {}
}

let app: INestApplication;
let ownerPool: Pool;
let runtimePool: Pool;
let a: ProvisionResult;
let b: ProvisionResult;
const operatorToken = 'bmc_operator-token-inventory';

const as = (org: ProvisionResult, token = org.token) => {
  const h = (r: request.Test) => r.set('authorization', `Bearer ${token}`).set('x-organization-id', org.orgId);
  const srv = () => request(app.getHttpServer());
  return {
    get: (p: string) => h(srv().get(p)),
    post: (p: string) => h(srv().post(p)),
    put: (p: string) => h(srv().put(p)),
  };
};
const op = () => as(a, operatorToken);

beforeAll(async () => {
  await resetDatabase();
  ownerPool = new Pool({ connectionString: ownerUrl, max: 2 });
  const ownerDb = new TenantDb(ownerPool);
  const base = { ownerName: 'Founder', monthlyCapUsd: 30 };
  a = await provisionOrganization(ownerDb, ownerPool, { ...base, orgSlug: 'bluemoney', orgName: 'Bluemoney', ownerEmail: 'founder@example.com' });
  b = await provisionOrganization(ownerDb, ownerPool, { ...base, orgSlug: 'cliente-x', orgName: 'Cliente X', ownerEmail: 'otro@example.com' });
  await ownerDb.withTenant(a.orgId, async (c) => {
    const id = (await c.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
    await c.query("INSERT INTO users (id, email, display_name) VALUES ($1, 'op@example.com', 'Operador')", [id]);
    await c.query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'operator')", [a.orgId, id]);
    await c.query("INSERT INTO api_tokens (user_id, token_hash, label) VALUES ($1, $2, 'test')", [id, hashApiToken(operatorToken)]);
  });
  const config = loadConfig({ DATABASE_URL: appUrl, REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379' });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
    .overrideProvider(RUN_QUEUE).useValue(new NoQueue()).compile();
  app = moduleRef.createNestApplication();
  await app.init();
  runtimePool = appPool();
});

afterAll(async () => {
  await app?.close();
  await ownerPool?.end();
  await runtimePool?.end();
});

describe('fardo de referencia: $600.000, 90 prendas', () => {
  let baleId: string;
  let skus: string[];

  it('registra el fardo con código propio y sus costos asociados', async () => {
    const res = await op().post('/inventory/bales')
      .send({ supplier: 'Proveedor Deportivo', description: 'Fardo deportivo XL', purchasedOn: '2026-12-01', costArs: 600000, declaredUnits: 90 })
      .expect(201);
    expect(res.body.code).toBe('F-0001');
    baleId = res.body.id;
    await op().post(`/inventory/bales/${baleId}/costs`).send({ kind: 'freight', amountArs: 20000, note: 'flete' }).expect(201);
    // Un ajuste corrige costos cargados: solo admin u owner.
    await op().post(`/inventory/bales/${baleId}/costs`).send({ kind: 'adjustment', amountArs: -1000 }).expect(403);
  });

  it('da de alta 90 prendas: 85 a la venta y 5 descartadas', async () => {
    const sellable = Array.from({ length: 85 }, (_, i) => ({
      line: 'deportiva', category: i % 2 ? 'campera' : 'buzo', brand: 'Adidas', size: 'L', condition: 'very_good',
      quality: 'A', listPriceArs: 25000, status: 'available',
    }));
    const discarded = Array.from({ length: 5 }, () => ({ category: 'remera', condition: 'fair', quality: 'C', status: 'discarded' }));
    // Fijar precio es nivel 3: el operador no puede.
    await op().post('/inventory/items').send({ baleId, items: sellable.slice(0, 1) }).expect(403);
    const res = await as(a).post('/inventory/items').send({ baleId, items: [...sellable, ...discarded] }).expect(201);
    expect(res.body).toHaveLength(90);
    skus = res.body.map((r: { sku: string }) => r.sku);
    expect(skus[0]).toBe('BM-00001');
    expect(new Set(skus).size).toBe(90);
  });

  it('calcula costo por prenda comercializable, % comercializable y valor del stock', async () => {
    const res = await op().get(`/inventory/bales/${baleId}`).expect(200);
    expect(res.body).toMatchObject({
      code: 'F-0001', purchase_cost_ars: '600000.00', extra_costs_ars: '20000.00', total_cost_ars: '620000.00',
      items_registered: '90', items_discarded: '5', items_sellable: '85', sellable_pct: '94.4',
      cost_per_sellable_item_ars: '7294.12', revenue_ars: '0', recovered_pct: '0.0',
    });
    const summary = await op().get('/inventory/summary').expect(200);
    const available = summary.body.by_status.find((r: { status: string }) => r.status === 'available');
    expect(available).toMatchObject({ items: 85, list_value_ars: '2125000.00' });
  });

  it('3 prendas vendidas por $70.000 en total: margen bruto y recupero parcial', async () => {
    const sale = await as(a).post('/sales').send({
      idempotencyKey: 'sale-ref-0001', channel: 'instagram', customer: { name: 'Juan', instagram: 'juan.ok' },
      items: [{ sku: skus[0], priceArs: 25000 }, { sku: skus[1], priceArs: 25000 }, { sku: skus[2], priceArs: 25000 }],
      discountArs: 5000,
    }).expect(201);
    expect(sale.body).toMatchObject({ code: 'V-00001', status: 'pending_payment', total_ars: '70000.00' });
    // El descuento se reparte entre las prendas: el fardo recibe lo efectivamente cobrado.
    await op().post(`/sales/${sale.body.id}/payments`).send({ idempotencyKey: 'pay-ref-0001', amountArs: 70000, method: 'transferencia' }).expect(201);
    const p = (await op().get(`/inventory/bales/${baleId}`).expect(200)).body;
    expect(p).toMatchObject({ items_sold: '3', revenue_ars: '70000.00', items_in_stock: '82' });
    expect(p.gross_margin_sold_ars).toBe('48117.64'); // 70.000 − 3 × 7.294,12
    expect(p.result_to_date_ars).toBe('-550000.00');
    expect(p.recovered_pct).toBe('11.3');
    expect(p.recovered_at).toBeNull();
  });
});

describe('una prenda no se vende dos veces', () => {
  let sku: string;

  beforeAll(async () => {
    const res = await as(a).post('/inventory/items')
      .send({ unitCostArs: 8000, items: [{ category: 'camiseta', brand: 'Bluemoney FC', line: 'bluemoney-fc', condition: 'new_with_tags', listPriceArs: 30000, status: 'available' }] })
      .expect(201);
    sku = res.body[0].sku;
  });

  it('dos ventas simultáneas de la misma prenda: una sola se concreta', async () => {
    const results = await Promise.all(['dup-sale-0001', 'dup-sale-0002', 'dup-sale-0003'].map((k) =>
      op().post('/sales').send({ idempotencyKey: k, channel: 'whatsapp', items: [{ sku }] })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);
    const item = (await op().get(`/inventory/items/${sku}`).expect(200)).body;
    expect(item.status).toBe('reserved');
  });

  it('la base rechaza una segunda venta activa aunque se saltee la API', async () => {
    const db = new TenantDb(runtimePool);
    await expect(db.withTenant(a.orgId, async (c) => {
      const s = await c.query<{ id: string }>(
        `INSERT INTO sales (organization_id, code, idempotency_key, channel, items_total_ars, created_by)
         VALUES (app.current_org(), 'V-X', 'bypass-api-01', 'otro', 30000, 'test') RETURNING id`,
      );
      await c.query(
        `INSERT INTO sale_items (sale_id, organization_id, item_id, price_ars)
         SELECT $1, app.current_org(), id, 30000 FROM items WHERE sku = $2`, [s.rows[0]!.id, sku],
      );
    })).rejects.toThrow(/sale_items_one_active_sale/);
  });

  it('repetir el pedido con la misma clave devuelve la misma venta', async () => {
    const first = await op().post('/sales').send({ idempotencyKey: 'dup-sale-0001', channel: 'whatsapp', items: [{ sku }] });
    const again = await op().post('/sales').send({ idempotencyKey: 'dup-sale-0001', channel: 'whatsapp', items: [{ sku }] });
    expect(again.body.id).toBe(first.body.id);
  });

  it('cancelar libera la prenda y la puede comprar otra persona', async () => {
    const sale = (await op().post('/sales').send({ idempotencyKey: 'dup-sale-0001', channel: 'whatsapp', items: [{ sku }] })).body;
    await op().post(`/sales/${sale.id}/cancel`).send({ reason: 'no respondió' }).expect(200);
    expect((await op().get(`/inventory/items/${sku}`)).body.status).toBe('available');
    const second = await op().post('/sales').send({ idempotencyKey: 'dup-sale-0004', channel: 'instagram', items: [{ sku }] }).expect(201);
    // Seña parcial: la prenda sigue reservada.
    await op().post(`/sales/${second.body.id}/payments`).send({ idempotencyKey: 'pay-dup-0001', amountArs: 10000, method: 'mercadopago' }).expect(201);
    expect((await op().get(`/inventory/items/${sku}`)).body.status).toBe('reserved');
    // No se cobra de más; el mismo cobro repetido no se duplica.
    await op().post(`/sales/${second.body.id}/payments`).send({ idempotencyKey: 'pay-dup-0002', amountArs: 25000, method: 'mercadopago' }).expect(409);
    await op().post(`/sales/${second.body.id}/payments`).send({ idempotencyKey: 'pay-dup-0001', amountArs: 10000, method: 'mercadopago' }).expect(201);
    // Con cobros no se cancela: hace falta un flujo de devolución.
    await op().post(`/sales/${second.body.id}/cancel`).send({ reason: 'arrepentido' }).expect(409);
    const done = await op().post(`/sales/${second.body.id}/payments`).send({ idempotencyKey: 'pay-dup-0003', amountArs: 20000, method: 'efectivo' }).expect(201);
    expect(done.body).toMatchObject({ status: 'paid', paid_ars: '30000.00' });
    expect(done.body.payments).toHaveLength(2);
  });

  it('guarda el historial completo de la prenda, con la venta y quién lo hizo', async () => {
    const item = (await op().get(`/inventory/items/${sku}`).expect(200)).body;
    expect(item.status).toBe('sold');
    expect(item.cost_ars).toBe('8000.00');
    expect(item.movements.map((m: { to_status: string }) => m.to_status)).toEqual(['available', 'reserved', 'available', 'reserved', 'sold']);
    expect(item.movements[2]).toMatchObject({ reason: 'no respondió', sale_code: 'V-00002' });
    expect(item.movements[4]).toMatchObject({ sale_code: 'V-00003' });
    expect(item.movements.every((m: { actor: string }) => m.actor.startsWith('human:'))).toBe(true);
    // Una prenda vendida no vuelve a disponible a mano.
    await op().put(`/inventory/items/${item.id}/status`).send({ status: 'available' }).expect(409);
  });
});

describe('precios, reservas vencidas y permisos', () => {
  let item: { id: string; sku: string };

  beforeAll(async () => {
    item = (await as(a).post('/inventory/items')
      .send({ unitCostArs: 5000, items: [{ category: 'short', condition: 'good', listPriceArs: 15000, status: 'available' }] })
      .expect(201)).body[0];
  });

  it('cambiar el precio es solo para admin u owner y queda en el historial', async () => {
    await op().put(`/inventory/items/${item.id}/price`).send({ listPriceArs: 12000 }).expect(403);
    await as(a).put(`/inventory/items/${item.id}/price`).send({ listPriceArs: 12000 }).expect(200);
    const detail = (await op().get(`/inventory/items/${item.sku}`)).body;
    expect(detail.price_changes.map((p: { new_price_ars: string }) => p.new_price_ars)).toEqual(['15000.00', '12000.00']);
    // Vender a otro precio que el de lista también es nivel 3.
    await op().post('/sales').send({ idempotencyKey: 'price-sale-01', channel: 'presencial', items: [{ sku: item.sku, priceArs: 9000 }] }).expect(403);
  });

  it('libera las reservas vencidas sin cobro', async () => {
    const sale = (await op().post('/sales').send({ idempotencyKey: 'expire-sale-01', channel: 'instagram', items: [{ sku: item.sku }] }).expect(201)).body;
    await new TenantDb(ownerPool).withTenant(a.orgId, (c) =>
      c.query("UPDATE sales SET reserved_until = now() - interval '1 hour' WHERE id = $1", [sale.id]));
    const res = await op().post('/sales/expire-reservations').expect(200);
    expect(res.body.expired).toEqual([sale.code]);
    expect((await op().get(`/inventory/items/${item.sku}`)).body.status).toBe('available');
    expect((await op().get(`/sales/${sale.id}`)).body).toMatchObject({ status: 'cancelled', cancel_reason: 'reserva vencida' });
  });

  it('otra organización no ve fardos, prendas ni ventas', async () => {
    expect((await as(b).get('/inventory/bales').expect(200)).body).toEqual([]);
    expect((await as(b).get('/inventory/items').expect(200)).body).toEqual([]);
    expect((await as(b).get('/sales').expect(200)).body).toEqual([]);
    await as(b).get(`/inventory/items/${item.sku}`).expect(404);
  });
});

describe('el historial financiero no se reescribe', () => {
  const db = () => new TenantDb(ownerPool);

  it('movimientos y cobros son append-only, incluso para el dueño de la base', async () => {
    await expect(db().withTenant(a.orgId, (c) => c.query("UPDATE item_movements SET reason = 'x'"))).rejects.toThrow(/append-only/);
    await expect(db().withTenant(a.orgId, (c) => c.query('DELETE FROM payments'))).rejects.toThrow(/append-only/);
    await expect(db().withTenant(a.orgId, (c) => c.query('UPDATE bale_costs SET amount_ars = 1'))).rejects.toThrow(/append-only/);
    await expect(db().withTenant(a.orgId, (c) => c.query('DELETE FROM item_price_changes'))).rejects.toThrow(/append-only/);
  });

  it('el costo de un fardo y los importes de una venta cobrada no se pueden editar', async () => {
    await expect(db().withTenant(a.orgId, (c) => c.query('UPDATE bales SET cost_ars = 1'))).rejects.toThrow(/immutable/);
    await expect(db().withTenant(a.orgId, (c) => c.query("UPDATE sales SET discount_ars = 0 WHERE status = 'paid'"))).rejects.toThrow(/immutable/);
    await expect(db().withTenant(a.orgId, (c) => c.query("UPDATE sales SET status = 'cancelled' WHERE status = 'paid'"))).rejects.toThrow(/paid sale/);
  });

  it('el rol de la aplicación no puede borrar ventas ni prendas', async () => {
    const app = new TenantDb(runtimePool);
    await expect(app.withTenant(a.orgId, (c) => c.query('DELETE FROM sales'))).rejects.toThrow(/permission denied/);
    await expect(app.withTenant(a.orgId, (c) => c.query('DELETE FROM items'))).rejects.toThrow(/permission denied/);
  });
});
