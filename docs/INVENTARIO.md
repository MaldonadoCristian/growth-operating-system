# Inventario y ventas · manual

Qué resuelve: saber qué prendas hay, cuánto costó cada una, cuánto dejó cada fardo y que **ninguna prenda se venda dos veces**. Todo queda registrado con quién y cuándo; nada financiero se borra ni se reescribe.

## Flujo
1. **Comprás un fardo** → `POST /inventory/bales` con costo, fecha, proveedor y prendas declaradas. Recibe código `F-0001`.
2. **Gastos del fardo** (flete, lavado, fotos) → `POST /inventory/bales/:id/costs`.
3. **Clasificás las prendas** → `POST /inventory/items` (hasta 200 por vez) con categoría, marca, talle, estado y calidad. Cada una recibe SKU `BM-00001`. Las que no sirven van como `discarded`.
4. **Precio** (solo admin u owner) → en el alta o con `PUT /inventory/items/:id/price`. Con precio, la prenda pasa a `available`.
5. **Alguien la quiere** → `POST /sales`: crea la venta `V-00001` y **reserva** las prendas (24 h por defecto). Si una ya está reservada o vendida, la venta se rechaza entera.
6. **Cobrás** → `POST /sales/:id/payments` (acepta señas). Cuando se completa el total, la venta queda pagada y las prendas vendidas.
7. **No pagó** → `POST /sales/:id/cancel`, o automático con `POST /sales/expire-reservations` (para correr cada hora).
8. **Envío** → `PUT /sales/:id/shipping` (`pending` → `shipped` → `delivered`).

## Consultas
- `GET /inventory/bales`: rentabilidad de cada fardo (costo por prenda, % comercializable, ingresos, margen, % recuperado, días hasta recuperar).
- `GET /inventory/items?status=available`: stock disponible.
- `GET /inventory/items/BM-00001`: ficha con costo prorrateado, historial de estados y de precios.
- `GET /inventory/summary`: cantidades y valor del stock por estado, y prendas sin movimiento hace 30 días.

## Permisos
| Acción | Rol mínimo |
|---|---|
| Cargar fardos, costos, prendas, ventas, cobros, cancelar | operator |
| Fijar o cambiar precios, vender a otro precio o con descuento, ajustes de costo | admin |

Todas las llamadas llevan `Authorization: Bearer <token>` y `x-organization-id`. Los agentes IA no tienen acceso a estas acciones.

## Qué falta
- Pantalla en el panel para cargar y vender sin usar la API (próximo paso).
- Importar el stock que ya tenés (planilla).
- Devoluciones con cobro, gastos generales y margen neto (Implementación 5).
