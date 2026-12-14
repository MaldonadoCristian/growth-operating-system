# Publicación automática (modo prueba)

El GOS publica solo lo que vos aprobaste y en el horario del calendario. Por defecto todo sale **en modo prueba**:

| Plataforma | Qué significa "prueba" | Por qué |
|---|---|---|
| Instagram | **Trial Reel**: lo ven sólo personas que no te siguen. Vos decidís en la app si lo pasás al perfil. | Meta lo permite por API (`trial_params`, graduación MANUAL). |
| TikTok | Post **privado** (`SELF_ONLY`): sólo vos lo ves. | Las apps de TikTok sin auditar sólo pueden publicar así. Para publicar público hay que pasar la auditoría de TikTok. |

El modo real (`--mode live`) queda bloqueado salvo que pongas `GOS_PUBLISH_ALLOW_LIVE=yes` en tu `.env`.

## Flujo diario

1. `gos produce` / pasos sueltos → video en `output/` con QA publicable (estado `READY_FOR_REVIEW`).
2. Lo mirás y lo aprobás para publicar: `python -m gos approve-publish <id> --by "Cristian"`.
3. Se programa: `python -m gos schedule --brand bluemoney --start 2026-12-14 --at 19:00 <id1> <id2> ...` (uno por día).
4. Cada 15 minutos corre `python -m gos publish-due --brand bluemoney --go` y publica lo que venció.
5. `python -m gos calendar --brand bluemoney` muestra qué salió y qué falta.

Sin `--go`, `publish` y `publish-due` sólo simulan (muestran qué harían, sin tocar nada).

## Conectar Instagram (una sola vez, ~20 min)

1. La cuenta @bluemoney.ind tiene que ser **profesional** (Empresa o Creador) y estar vinculada a una **Página de Facebook**.
2. En [developers.facebook.com](https://developers.facebook.com/) creá una app (tipo *Business*) y agregá el producto **Instagram** (API con inicio de sesión de Facebook).
3. Pedí los permisos `instagram_basic`, `instagram_content_publish` y `pages_read_engagement`. Mientras la app esté en modo desarrollo, alcanza con que vos seas administrador.
4. Con el *Graph API Explorer* generá un token de usuario con esos permisos, cambialo por uno de larga duración y anotá el **ID de la cuenta de Instagram** (`GET /me/accounts` → página → `instagram_business_account`).
5. En tu `.env` local (nunca en el chat ni en el repo):
   ```
   IG_USER_ID=...
   META_ACCESS_TOKEN=...
   META_GRAPH_VERSION=v23.0
   ```
6. Prueba: `python -m gos publish <id> --platform instagram` (simula) y después con `--go`.

## Carruseles de Instagram

Los carruseles (2 a 10 imágenes) se publican **siempre en modo real**: Instagram no tiene "Trial" para carruseles.
Por eso necesitan `GOS_PUBLISH_ALLOW_LIVE=yes` en el `.env` y un turno con `mode: live` en el calendario.

1. Además de los permisos de arriba, el token necesita `pages_manage_posts` y `pages_show_list`.
   La API de Instagram sólo acepta imágenes por URL pública: el GOS sube cada slide como **foto no publicada**
   de tu Página de Facebook (no aparece en el feed) y le pasa esa URL a Instagram. No hace falta otro hosting.
2. En el `.env`: `FB_PAGE_ID=...` (el ID de la Página vinculada a @bluemoney.ind, sale en `GET /me/accounts`).
3. Importar las slides ya diseñadas (PNG o JPG, se convierten a JPEG):
   ```
   python -m gos carousel-import --brand bluemoney --topic "..." --pillar educacion --slides carpeta --caption caption.txt
   ```
4. Revisarlas y aprobarlas vos: `python -m gos approve-publish <id> --by "Cristian"`.
5. Programar en fechas exactas: `python -m gos schedule --brand bluemoney --dates 2026-12-14,2026-12-16 --at 19:00 --mode live --platform instagram <id1> <id2>`.
6. Probar sin publicar: `python -m gos publish <id> --platform instagram --mode live` (simula). El Programador de tareas
   (`publish-due --go`) lo publica cuando vence el turno.

## Conectar TikTok (una sola vez, ~20 min + revisión de la app)

1. En [developers.tiktok.com](https://developers.tiktok.com/) creá una app, agregá **Login Kit** y **Content Posting API**, y activá **Direct Post**.
2. Pedí el scope `video.publish`. Mientras no esté auditada, sólo publica privado y hasta 5 usuarios: justo lo que necesitamos para probar.
3. La cuenta de TikTok tiene que estar en **privado** para publicar desde una app sin auditar.
4. Autorizá tu cuenta con el flujo OAuth de la app y guardá el token de usuario en tu `.env`:
   ```
   TIKTOK_ACCESS_TOKEN=...
   ```
   El token dura 24 h; el de refresco, 1 año (renovación automática: próxima fase).
5. Prueba: `python -m gos publish <id> --platform tiktok` (simula) y después con `--go`.

## Que corra solo

**Windows (Programador de tareas)**: crear tarea básica → "Diariamente" → repetir cada 15 minutos → acción:
`python -m gos publish-due --brand bluemoney --go` con "Iniciar en" = carpeta del repo.

**Mac / Linux (cron)**:
```
*/15 * * * * cd ~/growth-operating-system && python3 -m gos publish-due --brand bluemoney --go >> data/publish.log 2>&1
```

La computadora tiene que estar prendida a la hora programada. La nube de Claude no puede publicar: su red bloquea Meta y TikTok, y las credenciales viven sólo en tu máquina.

## Límites a tener en cuenta

- Instagram: 50 publicaciones por API cada 24 h por cuenta (límite vigente según Meta, 12/2026).
- TikTok: 6 inicios de publicación por minuto por token; app sin auditar = privado y máx. 5 usuarios por día.
