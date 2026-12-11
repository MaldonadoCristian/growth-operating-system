---
name: open-seo
description: Investiga demanda de búsqueda y palabras clave con OpenSEO (alternativa abierta a Semrush/Ahrefs) para elegir temas, títulos y captions con datos. Usar cuando haya que priorizar temas, validar si un tema interesa, escribir títulos/captions buscables o trabajar el SEO de la web de Jaman.
---

# OpenSEO en el GOS

**Qué es:** herramienta SEO: palabras clave, ranking, competidores, backlinks, auditoría de sitio, visibilidad en IA
(github.com/every-app/open-seo). Licencia **MIT**. Tiene servidor **MCP** propio para agentes como Claude Code.

**Costo:** los datos vienen de **DataForSEO** (pago por uso, con API key propia). Opciones:
- Hosteado en openseo.so (gratis para probar; USD 10/mes de suscripción opcional + consumo).
- Self-host con Docker (PC o servidor) o Cloudflare. No corre en la nube de Claude (sin Docker).

## Instalación
1. Crear cuenta en DataForSEO y cargar saldo mínimo. La key va **sólo** en la config de OpenSEO, nunca en el chat ni en el repo.
2. Usar openseo.so o seguir `docs/SELF_HOSTING_DOCKER.md` del repo de OpenSEO.
3. Conectar el MCP a Claude siguiendo openseo.so/docs/mcp (lo hace Cristian; Claude no maneja la key).

## Cómo lo usamos
- **BlueMoney:** antes de elegir el tema del día, comparar volumen de búsqueda de 3-5 candidatos
  (ej. "historia de Ralph Lauren", "cómo reconocer ropa vintage original", "qué es un fardo") en Argentina/Latam.
  Las palabras con demanda van al título, primera línea del caption y hashtags.
- **Jaman:** auditoría del sitio y keywords locales ("constructora en <ciudad>", "casa llave en mano").
- Guardar los hallazgos en el brief (`gos new ... --notes "..."`), con fecha y fuente.

## Reglas
- Cada consulta gasta saldo de DataForSEO: hacer pocas y concretas, avisar el costo estimado antes de lotes grandes.
- Un dato de volumen no reemplaza la línea editorial: no perseguir búsquedas a costa de la identidad de la marca.
