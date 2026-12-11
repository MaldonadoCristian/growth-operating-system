# Herramientas externas de la fábrica de contenido

Pedido de Cristian (11/12/2026): sumar estas apps al GOS. Son **aplicaciones**, no Claude Skills, así que cada una tiene
una skill propia en `.claude/skills/<nombre>/SKILL.md` que explica cuándo usarla, cómo instalarla y las reglas.
No se copió código de ninguna al repo: el GOS sólo las usa como programas aparte (por eso las licencias AGPL/GPL no
nos obligan a nada mientras no las modifiquemos y ofrezcamos por red).

**Dónde corren:** la nube de Claude no tiene GPU ni Docker y bloquea varias APIs, así que **ninguna corre acá**.
Las apps de escritorio van en la PC de Cristian; las de servidor (Plane, Chatwoot, Cal.diy, OpenSEO self-host,
AppFlowy Cloud) en un servidor/VPS o en su versión cloud. HyperFrames ya está conectado a Claude como conector.

| Prioridad BlueMoney | Herramienta | Para qué en el GOS | Licencia | Dónde corre | Costo |
|---|---|---|---|---|---|
| 1 | HyperFrames (HeyGen) | Acabado del Reel: efectos, subtítulos cinéticos, gráficos animados | Apache-2.0 | Conector de Claude / CLI local (Node 22.19+) | Plan gratis |
| 2 | ComfyUI | Visuales IA, upscale, recorte, foto a video | GPL-3.0 | PC con GPU | Gratis (modelos: revisar licencia) |
| 3 | OpenWhispr | Dictar ideas, feedback de guiones, reuniones | MIT | Escritorio | Gratis local |
| 4 | VoiceStudio | Tiempos de subtítulos gratis, borradores de voz, doblaje | AGPL-3.0 | Escritorio (mejor con GPU) | Gratis |
| 5 | Cap | Clips a cámara y grabaciones de pantalla | AGPL-3.0 | Escritorio | Gratis local |
| 6 | Chatwoot | Bandeja única Instagram/WhatsApp para leads de los Reels | MIT (+ enterprise/) | Servidor Docker o Cloud | Servidor ~USD 10-20/mes o Cloud pago |
| 7 | OpenSEO | Demanda de búsqueda para elegir temas y títulos | MIT | openseo.so o Docker | DataForSEO por uso |
| 8 | AppFlowy | Calendario editorial, ideas, wiki de marca | AGPL-3.0 | Escritorio (gratis) / Cloud | Gratis local |
| 9 | Plane | Tareas y ciclos con equipo/cliente (Jaman 30 videos/mes) | AGPL-3.0 | Plane Cloud gratis / Docker | Gratis base |
| 10 | Cal.diy | Agenda de visitas (Jaman) y consultas | MIT | Servidor (Node + Postgres) | Gratis; sus autores lo marcan "no productivo" |

**Superposiciones:** AppFlowy y Plane cubren cosas parecidas (elegir una si trabaja solo); Cal.diy se pisa con las
reuniones de HubSpot y, para un cliente, conviene Cal.com hosteado; VoiceStudio no reemplaza a ElevenLabs para lo publicable.

**Reglas que valen para todas:** las claves se cargan en cada app o en `.env` local, nunca en el chat ni en el repo;
Claude no crea cuentas, no clona voces, no publica ni manda mensajes a clientes; todo lo que sale de estas apps pasa por QA
y por la revisión de Cristian.

**Orden sugerido para instalar:** HyperFrames (ya está) → OpenWhispr y Cap (5 minutos cada una) → ComfyUI si la PC tiene GPU →
VoiceStudio → Chatwoot cuando haya servidor → el resto según necesidad.
