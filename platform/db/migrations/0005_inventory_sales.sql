-- 0005 · Inventario y ventas: trazabilidad fardo → prenda → venta.
-- Reglas del negocio que la base hace cumplir (no solo la API):
--   * Una prenda no puede estar en dos ventas activas (índice único parcial).
--   * Cada cambio de estado de una prenda queda en item_movements (trigger), que es append-only.
--   * Pagos, costos de fardo y cambios de precio son append-only: el historial financiero no se reescribe.
--   * Montos en ARS con numeric(14,2); fechas con zona horaria.
-- Todo es por organización (RLS forzado), igual que el resto del Core.

-- Quién hizo el cambio, para el historial. La API lo fija por transacción con
-- set_config('app.actor', '<tipo>:<id>', true); sin él queda 'system:unknown'.
CREATE OR REPLACE FUNCTION app.current_actor() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.actor', true), ''), 'system:unknown')
$$;

CREATE OR REPLACE FUNCTION app.reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

-- Contadores por organización para códigos legibles (F-0001, BM-00001, V-00001).
CREATE TABLE inventory_counters (
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  kind             text NOT NULL CHECK (kind IN ('bale', 'item', 'sale')),
  value            bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, kind)
);

CREATE OR REPLACE FUNCTION app.next_code(p_kind text, p_prefix text, p_width int) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  INSERT INTO inventory_counters (organization_id, kind, value)
  VALUES (app.current_org(), p_kind, 1)
  ON CONFLICT (organization_id, kind) DO UPDATE SET value = inventory_counters.value + 1
  RETURNING value INTO v;
  RETURN p_prefix || lpad(v::text, p_width, '0');
END $$;

CREATE TABLE suppliers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  notes            text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name),
  UNIQUE (id, organization_id)
);

CREATE TYPE bale_status AS ENUM ('ordered', 'received', 'sorted', 'closed');

-- Fardo: la compra. El costo y la cantidad declarada no se pisan: las correcciones
-- van como costos adicionales (bale_costs), así el historial queda completo.
CREATE TABLE bales (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code             text NOT NULL,
  supplier_id      uuid,
  description      text NOT NULL DEFAULT '',
  purchased_on     date NOT NULL,
  cost_ars         numeric(14,2) NOT NULL CHECK (cost_ars >= 0),
  declared_units   integer CHECK (declared_units IS NULL OR declared_units > 0),
  status           bale_status NOT NULL DEFAULT 'received',
  notes            text NOT NULL DEFAULT '',
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code),
  UNIQUE (id, organization_id),
  FOREIGN KEY (supplier_id, organization_id) REFERENCES suppliers (id, organization_id)
);

CREATE OR REPLACE FUNCTION app.protect_bale_cost() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.cost_ars IS DISTINCT FROM OLD.cost_ars OR NEW.purchased_on IS DISTINCT FROM OLD.purchased_on THEN
    RAISE EXCEPTION 'bale cost and purchase date are immutable; record an adjustment in bale_costs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bales_protect_cost BEFORE UPDATE ON bales
  FOR EACH ROW EXECUTE FUNCTION app.protect_bale_cost();

-- Costos asociados al fardo: flete, lavado/acondicionamiento, fotografía, ajustes.
CREATE TABLE bale_costs (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  bale_id          uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('freight', 'conditioning', 'photography', 'publishing', 'adjustment', 'other')),
  amount_ars       numeric(14,2) NOT NULL CHECK (amount_ars <> 0 AND (amount_ars > 0 OR kind = 'adjustment')),
  note             text NOT NULL DEFAULT '',
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (bale_id, organization_id) REFERENCES bales (id, organization_id)
);
CREATE TRIGGER bale_costs_append_only BEFORE UPDATE OR DELETE ON bale_costs
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

CREATE TYPE item_status AS ENUM ('in_preparation', 'available', 'reserved', 'sold', 'discarded');
CREATE TYPE item_condition AS ENUM ('new_with_tags', 'like_new', 'very_good', 'good', 'fair');

-- Prenda: unidad única e identificable. Sin fardo = producto propio o comprado suelto.
CREATE TABLE items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  sku              text NOT NULL,
  bale_id          uuid,
  line             text NOT NULL DEFAULT 'otra'
                     CHECK (line ~ '^[a-z][a-z0-9_-]{1,40}$'),   -- premium, deportiva, vintage, casual, basica, bluemoney-fc...
  category         text NOT NULL CHECK (length(category) BETWEEN 1 AND 80),  -- campera, buzo, remera, short...
  brand            text NOT NULL DEFAULT '',
  size             text NOT NULL DEFAULT '',
  condition        item_condition NOT NULL,
  quality          text NOT NULL DEFAULT 'B' CHECK (quality IN ('A+', 'A', 'B', 'C')),
  demand           text CHECK (demand IS NULL OR demand IN ('alta', 'media', 'baja')),
  exclusive        boolean NOT NULL DEFAULT false,
  description      text NOT NULL DEFAULT '',
  -- Costo fuera de fardo (prenda suelta o propia). Para prendas de fardo el costo sale del prorrateo.
  unit_cost_ars    numeric(14,2) CHECK (unit_cost_ars IS NULL OR unit_cost_ars >= 0),
  list_price_ars   numeric(14,2) CHECK (list_price_ars IS NULL OR list_price_ars > 0),
  status           item_status NOT NULL DEFAULT 'in_preparation',
  location         text NOT NULL DEFAULT '',
  published_at     timestamptz,
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, sku),
  UNIQUE (id, organization_id),
  FOREIGN KEY (bale_id, organization_id) REFERENCES bales (id, organization_id),
  -- No se puede poner a la venta sin precio.
  CHECK (status NOT IN ('available', 'reserved', 'sold') OR list_price_ars IS NOT NULL)
);
CREATE INDEX items_by_status ON items (organization_id, status);
CREATE INDEX items_by_bale ON items (organization_id, bale_id);

-- Historial de estados de cada prenda. Lo escribe un trigger: no depende de que la API se acuerde.
CREATE TABLE item_movements (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  item_id          uuid NOT NULL,
  from_status      item_status,
  to_status        item_status NOT NULL,
  sale_id          uuid,
  reason           text NOT NULL DEFAULT '',
  actor            text NOT NULL,
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, organization_id) REFERENCES items (id, organization_id)
);
CREATE INDEX item_movements_by_item ON item_movements (organization_id, item_id, occurred_at);
CREATE TRIGGER item_movements_append_only BEFORE UPDATE OR DELETE ON item_movements
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

CREATE OR REPLACE FUNCTION app.log_item_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO item_movements (organization_id, item_id, from_status, to_status, sale_id, reason, actor)
    VALUES (
      NEW.organization_id, NEW.id,
      CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END,
      NEW.status,
      NULLIF(current_setting('app.sale_id', true), '')::uuid,
      COALESCE(current_setting('app.reason', true), ''),
      app.current_actor()
    );
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER items_log_movement AFTER INSERT OR UPDATE OF status ON items
  FOR EACH ROW EXECUTE FUNCTION app.log_item_movement();

CREATE OR REPLACE FUNCTION app.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER items_touch BEFORE UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- Cambios de precio: solo admin u owner (nivel 3), con historial.
CREATE TABLE item_price_changes (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  item_id          uuid NOT NULL,
  old_price_ars    numeric(14,2),
  new_price_ars    numeric(14,2) NOT NULL CHECK (new_price_ars > 0),
  actor            text NOT NULL,
  occurred_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, organization_id) REFERENCES items (id, organization_id)
);
CREATE TRIGGER item_price_changes_append_only BEFORE UPDATE OR DELETE ON item_price_changes
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- Clientes: solo lo necesario para vender y enviar.
CREATE TABLE customers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  instagram        text CHECK (instagram IS NULL OR instagram ~ '^@?[A-Za-z0-9._]{1,30}$'),
  phone            text CHECK (phone IS NULL OR phone ~ '^\+?[0-9 ()-]{6,20}$'),
  email            text CHECK (email IS NULL OR position('@' IN email) > 1),
  notes            text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX customers_instagram ON customers (organization_id, lower(instagram)) WHERE instagram IS NOT NULL;

CREATE TYPE sale_status AS ENUM ('pending_payment', 'paid', 'cancelled');
CREATE TYPE shipping_status AS ENUM ('not_required', 'pending', 'shipped', 'delivered');

-- Venta: mientras espera el pago, sus prendas quedan reservadas hasta reserved_until.
CREATE TABLE sales (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code                text NOT NULL,
  idempotency_key     text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  customer_id         uuid,
  channel             text NOT NULL CHECK (channel IN ('instagram', 'whatsapp', 'presencial', 'web', 'otro')),
  status              sale_status NOT NULL DEFAULT 'pending_payment',
  items_total_ars     numeric(14,2) NOT NULL CHECK (items_total_ars >= 0),
  discount_ars        numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_ars >= 0),
  shipping_charged_ars numeric(14,2) NOT NULL DEFAULT 0 CHECK (shipping_charged_ars >= 0),
  total_ars           numeric(14,2) GENERATED ALWAYS AS (items_total_ars - discount_ars + shipping_charged_ars) STORED,
  shipping            shipping_status NOT NULL DEFAULT 'not_required',
  reserved_until      timestamptz,
  notes               text NOT NULL DEFAULT '',
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  cancelled_at        timestamptz,
  cancel_reason       text,
  UNIQUE (organization_id, code),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (id, organization_id),
  FOREIGN KEY (customer_id, organization_id) REFERENCES customers (id, organization_id),
  CHECK (discount_ars <= items_total_ars)
);
CREATE INDEX sales_by_status ON sales (organization_id, status, created_at DESC);

-- Una vez cobrada, los importes de la venta no cambian.
CREATE OR REPLACE FUNCTION app.protect_sale_amounts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.items_total_ars, NEW.discount_ars, NEW.shipping_charged_ars)
     IS DISTINCT FROM (OLD.items_total_ars, OLD.discount_ars, OLD.shipping_charged_ars) THEN
    RAISE EXCEPTION 'sale amounts are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'paid' AND NEW.status <> 'paid' THEN
    RAISE EXCEPTION 'a paid sale cannot change status (refunds are a separate flow)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'a cancelled sale cannot be reopened' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_protect_amounts BEFORE UPDATE ON sales
  FOR EACH ROW EXECUTE FUNCTION app.protect_sale_amounts();

CREATE TABLE sale_items (
  sale_id          uuid NOT NULL,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  item_id          uuid NOT NULL,
  price_ars        numeric(14,2) NOT NULL CHECK (price_ars > 0),
  active           boolean NOT NULL DEFAULT true,   -- false cuando la venta se cancela
  PRIMARY KEY (sale_id, item_id),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales (id, organization_id),
  FOREIGN KEY (item_id, organization_id) REFERENCES items (id, organization_id)
);
-- La regla central: una prenda, a lo sumo una venta activa.
CREATE UNIQUE INDEX sale_items_one_active_sale ON sale_items (item_id) WHERE active;

-- Cobros: lo efectivamente recibido. Append-only.
CREATE TABLE payments (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  sale_id          uuid NOT NULL,
  idempotency_key  text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  amount_ars       numeric(14,2) NOT NULL CHECK (amount_ars > 0),
  method           text NOT NULL CHECK (method IN ('efectivo', 'transferencia', 'mercadopago', 'tarjeta', 'otro')),
  received_at      timestamptz NOT NULL DEFAULT now(),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales (id, organization_id)
);
CREATE TRIGGER payments_append_only BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- Row Level Security ---------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_counters', 'suppliers', 'bales', 'bale_costs', 'items', 'item_movements',
                           'item_price_changes', 'customers', 'sales', 'sale_items', 'payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (organization_id = app.current_org())
                    WITH CHECK (organization_id = app.current_org())', t);
  END LOOP;
END $$;
CREATE TRIGGER inventory_tables_no_truncate BEFORE TRUNCATE ON item_movements
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();
CREATE TRIGGER payments_no_truncate BEFORE TRUNCATE ON payments
  FOR EACH STATEMENT EXECUTE FUNCTION app.reject_mutation();

-- Rentabilidad por fardo ------------------------------------------------------
-- security_invoker: la vista respeta el RLS de quien consulta.
-- Ingresos = precio cobrado por prenda, neto del descuento de la venta.
-- Costo total = compra + costos asociados. Se reparte en partes iguales entre las prendas
-- no descartadas (las descartadas no cargan costo propio: su costo lo absorben las demás).
CREATE VIEW bale_profitability WITH (security_invoker = true) AS
WITH paid_sales AS (
  -- El descuento de la venta se reparte entre sus prendas en proporción al precio.
  -- El envío cobrado no es ingreso de la prenda: compensa el costo del envío.
  SELECT id, paid_at,
         CASE WHEN items_total_ars > 0 THEN (items_total_ars - discount_ars) / items_total_ars ELSE 0 END AS discount_factor
  FROM sales WHERE status = 'paid'
),
costs AS (
  SELECT b.id AS bale_id, b.cost_ars + COALESCE(SUM(c.amount_ars), 0) AS total_cost_ars,
         COALESCE(SUM(c.amount_ars), 0) AS extra_costs_ars
  FROM bales b LEFT JOIN bale_costs c ON c.bale_id = b.id
  GROUP BY b.id, b.cost_ars
),
units AS (
  SELECT bale_id,
         count(*) AS items_registered,
         count(*) FILTER (WHERE status = 'discarded') AS items_discarded,
         count(*) FILTER (WHERE status <> 'discarded') AS items_sellable,
         count(*) FILTER (WHERE status = 'sold') AS items_sold,
         count(*) FILTER (WHERE status IN ('available', 'reserved')) AS items_in_stock,
         count(*) FILTER (WHERE status = 'in_preparation') AS items_in_preparation
  FROM items WHERE bale_id IS NOT NULL GROUP BY bale_id
),
revenue AS (
  SELECT i.bale_id, round(SUM(si.price_ars * s.discount_factor), 2) AS revenue_ars, max(s.paid_at) AS last_sale_at
  FROM sale_items si
  JOIN paid_sales s ON s.id = si.sale_id
  JOIN items i ON i.id = si.item_id
  WHERE si.active AND i.bale_id IS NOT NULL
  GROUP BY i.bale_id
),
recovery AS (
  -- Primer momento en que lo cobrado por prendas del fardo cubrió su costo total.
  SELECT bale_id, min(paid_at) AS recovered_at FROM (
    SELECT i.bale_id, s.paid_at,
           SUM(si.price_ars * s.discount_factor) OVER (PARTITION BY i.bale_id ORDER BY s.paid_at, si.item_id) AS cumulative
    FROM sale_items si
    JOIN paid_sales s ON s.id = si.sale_id
    JOIN items i ON i.id = si.item_id
    WHERE si.active AND i.bale_id IS NOT NULL
  ) x JOIN costs c USING (bale_id)
  WHERE x.cumulative >= c.total_cost_ars
  GROUP BY bale_id
)
SELECT
  b.id AS bale_id, b.code, b.purchased_on, b.declared_units, b.cost_ars AS purchase_cost_ars,
  c.extra_costs_ars, c.total_cost_ars,
  COALESCE(u.items_registered, 0) AS items_registered,
  COALESCE(u.items_discarded, 0) AS items_discarded,
  COALESCE(u.items_sellable, 0) AS items_sellable,
  COALESCE(u.items_in_preparation, 0) AS items_in_preparation,
  COALESCE(u.items_in_stock, 0) AS items_in_stock,
  COALESCE(u.items_sold, 0) AS items_sold,
  CASE WHEN COALESCE(u.items_registered, 0) > 0
       THEN round(100.0 * u.items_sellable / u.items_registered, 1) END AS sellable_pct,
  CASE WHEN COALESCE(u.items_sellable, 0) > 0
       THEN round(c.total_cost_ars / u.items_sellable, 2) END AS cost_per_sellable_item_ars,
  COALESCE(r.revenue_ars, 0) AS revenue_ars,
  COALESCE(r.revenue_ars, 0)
    - CASE WHEN COALESCE(u.items_sellable, 0) > 0
           THEN round(c.total_cost_ars / u.items_sellable, 2) * u.items_sold ELSE 0 END AS gross_margin_sold_ars,
  COALESCE(r.revenue_ars, 0) - c.total_cost_ars AS result_to_date_ars,
  CASE WHEN c.total_cost_ars > 0 THEN round(100.0 * COALESCE(r.revenue_ars, 0) / c.total_cost_ars, 1) END AS recovered_pct,
  rc.recovered_at,
  CASE WHEN rc.recovered_at IS NOT NULL
       THEN (rc.recovered_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date - b.purchased_on END AS days_to_recover,
  r.last_sale_at
FROM bales b
JOIN costs c ON c.bale_id = b.id
LEFT JOIN units u ON u.bale_id = b.id
LEFT JOIN revenue r ON r.bale_id = b.id
LEFT JOIN recovery rc ON rc.bale_id = b.id;

-- Grants para el rol de runtime -----------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'creative_os_app') THEN
    GRANT EXECUTE ON FUNCTION app.current_actor(), app.next_code(text, text, int) TO creative_os_app;
    GRANT SELECT, INSERT, UPDATE ON inventory_counters, suppliers, bales, items, customers, sales, sale_items
      TO creative_os_app;
    GRANT SELECT, INSERT ON bale_costs, item_movements, item_price_changes, payments TO creative_os_app;
    GRANT SELECT ON bale_profitability TO creative_os_app;
  END IF;
END $$;
