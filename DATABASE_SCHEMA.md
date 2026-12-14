# Database Schema · Bluemoney Creative OS

PostgreSQL 16. Migraciones en `platform/db/migrations/` (se aplican en orden, una sola vez). Todas las tablas de negocio llevan `organization_id` con RLS forzado (ADR-002). Montos en ARS con `numeric(14,2)`; fechas `timestamptz`.

## Núcleo (0001–0004)
| Tabla | Qué guarda |
|---|---|
| `organizations`, `users`, `memberships`, `projects` | Organizaciones, personas, roles (owner/admin/operator/viewer) y proyectos |
| `audit_events` | Registro de auditoría append-only de toda acción |
| `api_tokens` | Tokens de API (solo el SHA-256) |
| `agents`, `skills`, `skill_assignments`, `agent_runs`, `budgets` | Agentes IA, skills, ejecuciones y presupuestos |
| `content_pieces`, `approvals`, `production_jobs` | Pipeline creativo y puente con GOS |

## Inventario y ventas (0005)
Trazabilidad fardo → prenda → venta → cobro.

| Tabla | Qué guarda | Reglas |
|---|---|---|
| `suppliers` | Proveedores de fardos | Nombre único por organización |
| `bales` | Fardos: código `F-0001`, proveedor, fecha, costo ARS, prendas declaradas | Costo y fecha de compra no se editan (trigger); correcciones van a `bale_costs` |
| `bale_costs` | Flete, acondicionamiento, fotografía, publicación, ajustes | Append-only; `adjustment` (puede ser negativo) solo admin |
| `items` | Prendas: SKU `BM-00001`, fardo, línea, categoría, marca, talle, estado, calidad, demanda, exclusividad, precio de lista, estado, ubicación | No puede estar disponible, reservada o vendida sin precio |
| `item_movements` | Cada cambio de estado de cada prenda, con venta, motivo y actor | Lo escribe un trigger; append-only |
| `item_price_changes` | Historial de precios | Append-only; solo admin fija precios |
| `customers` | Clientes (nombre, Instagram, teléfono, email) | Instagram único por organización |
| `sales` | Ventas `V-00001`: canal, importes, envío, reserva hasta | Idempotente por clave; importes inmutables; pagada o cancelada no se reabre |
| `sale_items` | Prendas de cada venta con su precio | **Índice único parcial: una prenda, a lo sumo una venta activa** |
| `payments` | Cobros efectivos (método, fecha) | Append-only; idempotente; no se cobra de más |
| `inventory_counters` | Numeradores por organización | — |

Estados de una prenda: `in_preparation` → `available` → `reserved` → `sold`, o `discarded`. Reservar y vender solo ocurre a través de una venta; cancelar o vencer la reserva la devuelve a `available`.

### Vista `bale_profitability`
Por fardo: costo de compra, costos asociados, costo total, prendas registradas/descartadas/comercializables/en preparación/en stock/vendidas, % comercializable, costo por prenda comercializable (costo total ÷ comercializables), ingresos (precio cobrado neto del descuento de la venta, sin el envío), margen bruto de lo vendido, resultado a la fecha, % recuperado, fecha y días hasta recuperar la inversión. `security_invoker`: respeta el RLS de quien consulta.

Pendiente (Implementación 5): gastos generales, flujo de devoluciones, costo de envío real por venta y margen neto.
