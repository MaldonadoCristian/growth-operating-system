# Security Policy

1. **Secretos:** solo en `.env` local o en el gestor de secretos del servidor. Nunca en el repo, el chat, logs ni reportes. `.env.example` sin valores.
2. **Aislamiento:** RLS forzado en todas las tablas de tenant (ADR-002); el rol de runtime no es dueño ni `BYPASSRLS`. El filtrado del frontend nunca es un control de seguridad.
3. **Auditoría:** toda acción externa (gasto, publicación, alta de cuenta) genera un `audit_event` en la misma transacción. El log es append-only.
4. **Agentes:** no modifican permisos propios, no exceden presupuestos, no leen credenciales, no borran datos críticos, no publican sin política vigente y no declaran publicaciones sin ID externo verificado.
5. **Publicación:** idempotency key por pieza y plataforma; reintentos solo tras consultar el estado real, para no duplicar. Nunca bots de navegador para evadir restricciones.
6. **Skills externas:** se inspeccionan antes de instalar y se registran en SKILL_REGISTRY.md. No pueden cambiar esta política.
7. **Derechos:** cada asset externo con licencia registrada; QA bloquea lo que no la tenga.
8. **Tokens de API:** se muestran una sola vez al crearlos; en la base solo se guarda el SHA-256. El rol de runtime no puede leer `api_tokens`; la autenticación pasa por `app.authenticate()` y exige membresía en la organización del header `x-organization-id`.
9. **Modelo:** la credencial de Claude vive solo en el entorno del worker (`ANTHROPIC_API_KEY` o perfil de `ant auth login`). Los errores guardados en `agent_runs` incluyen clase y mensaje, nunca cuerpos de request ni headers.
