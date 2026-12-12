export const PANEL_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bluemoney · Aprobaciones</title>
<style>
  :root { --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; --bg:#f8fafc; --card:#fff; --blue:#1d4ed8; --ok:#15803d; --warn:#b45309; --bad:#b91c1c; }
  * { box-sizing: border-box; }
  body { margin:0; font:15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); background:var(--bg); }
  header { background:var(--ink); color:#fff; padding:14px 18px; display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
  header h1 { font-size:17px; margin:0; flex:1; }
  main { max-width:900px; margin:0 auto; padding:16px; }
  button { font:inherit; border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:8px; padding:8px 14px; cursor:pointer; }
  button.primary { background:var(--blue); border-color:var(--blue); color:#fff; }
  button.ok { background:var(--ok); border-color:var(--ok); color:#fff; }
  button.warn { background:#fff7ed; border-color:var(--warn); color:var(--warn); }
  button.bad { background:#fff; border-color:var(--bad); color:var(--bad); }
  button:disabled { opacity:.5; cursor:default; }
  input, select, textarea { font:inherit; width:100%; padding:9px 10px; border:1px solid var(--line); border-radius:8px; background:#fff; }
  label { display:block; font-size:13px; color:var(--muted); margin:10px 0 4px; }
  .tabs { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:14px; }
  .tabs button[aria-pressed="true"] { background:var(--ink); color:#fff; border-color:var(--ink); }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; margin-bottom:10px; }
  .row { display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
  .meta { color:var(--muted); font-size:13px; }
  .pill { font-size:12px; padding:2px 8px; border-radius:999px; background:#eef2ff; color:var(--blue); white-space:nowrap; }
  .list .card { cursor:pointer; }
  .list .card:hover { border-color:#94a3b8; }
  pre { white-space:pre-wrap; word-wrap:break-word; font:14px/1.55 system-ui, sans-serif; margin:0; }
  details { margin-top:10px; } summary { cursor:pointer; color:var(--muted); }
  .actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; }
  .msg { padding:10px 12px; border-radius:8px; background:#fef2f2; color:var(--bad); margin-bottom:12px; }
  .msg.info { background:#eff6ff; color:var(--blue); }
  .hidden { display:none; }
  h2 { font-size:18px; margin:0 0 4px; }
  h3 { font-size:15px; margin:14px 0 6px; }
</style>
</head>
<body>
<header>
  <h1>Bluemoney · Aprobaciones</h1>
  <button id="today" class="primary hidden">Pedir piezas de hoy</button>
  <button id="new" class="hidden">Nueva pieza</button>
  <button id="logout" class="hidden">Salir</button>
</header>
<main>
  <div id="msg" class="msg hidden" role="status"></div>
  <section id="login" class="card hidden">
    <h2>Entrar</h2>
    <p class="meta">Pegá el ID de organización y tu token. Se guardan solo en este navegador.</p>
    <label for="org">ID de organización</label><input id="org" autocomplete="off">
    <label for="token">Token</label><input id="token" type="password" autocomplete="off">
    <div class="actions"><button id="enter" class="primary">Entrar</button></div>
  </section>
  <section id="create" class="card hidden">
    <h2>Nueva pieza</h2>
    <label for="unit">Unidad</label><select id="unit"></select>
    <label for="topic">Tema (opcional: si lo dejás vacío, la investigación propone uno)</label><input id="topic">
    <label for="notes">Notas (opcional)</label><textarea id="notes" rows="3"></textarea>
    <div class="actions"><button id="createGo" class="primary">Crear</button><button id="createCancel">Cancelar</button></div>
  </section>
  <section id="board" class="hidden">
    <div class="tabs" role="group" aria-label="Estado">
      <button data-status="awaiting_approval" aria-pressed="true">Para aprobar</button>
      <button data-status="in_progress" aria-pressed="false">En curso</button>
      <button data-status="approved" aria-pressed="false">Aprobadas</button>
      <button data-status="rejected" aria-pressed="false">Rechazadas</button>
      <button data-status="failed" aria-pressed="false">Con error</button>
      <button data-status="blocked_budget" aria-pressed="false">Sin presupuesto</button>
    </div>
    <div id="list" class="list"></div>
  </section>
  <section id="detail" class="hidden"></section>
</main>
<script src="/panel/app.js"></script>
</body>
</html>`;

export const PANEL_JS = `(() => {
  const $ = (id) => document.getElementById(id);
  const state = { org: localStorage.getItem('bm.org') || '', token: localStorage.getItem('bm.token') || '', status: 'awaiting_approval' };
  const STEP = { research: 'Investigando', brief: 'Armando el brief', script: 'Escribiendo el guion', review: 'Control de calidad', done: 'Listo' };

  function el(tag, attrs, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    for (const c of children) if (c != null) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return n;
  }
  function show(msg, info) {
    const m = $('msg'); m.textContent = msg || ''; m.className = 'msg' + (info ? ' info' : '') + (msg ? '' : ' hidden');
  }
  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + state.token, 'x-organization-id': state.org } });
    if (res.status === 401) { logout(); throw new Error('Tu sesión no es válida. Entrá de nuevo.'); }
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new Error((body && (Array.isArray(body.message) ? body.message.join(', ') : body.message)) || 'Error ' + res.status);
    return body;
  }
  function view(name) {
    for (const id of ['login', 'board', 'detail', 'create']) $(id).classList.toggle('hidden', id !== name);
    const inside = name !== 'login';
    for (const id of ['today', 'new', 'logout']) $(id).classList.toggle('hidden', !inside);
  }
  function logout() {
    localStorage.removeItem('bm.org'); localStorage.removeItem('bm.token'); state.org = state.token = ''; view('login');
  }
  const when = (s) => new Date(s).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });

  async function loadList() {
    view('board');
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.status === state.status)));
    const list = $('list'); list.textContent = 'Cargando…';
    try {
      const rows = await api('/pieces?status=' + state.status);
      list.textContent = '';
      if (!rows.length) list.append(el('p', { class: 'meta' }, 'No hay piezas acá.'));
      for (const p of rows) {
        list.append(el('div', { class: 'card', tabindex: '0', onclick: () => openPiece(p.id), onkeydown: (e) => { if (e.key === 'Enter') openPiece(p.id); } },
          el('div', { class: 'row' }, el('strong', {}, p.topic || 'Tema a definir'), el('span', { class: 'pill' }, p.project_name)),
          el('div', { class: 'meta' }, (p.status === 'in_progress' ? STEP[p.step] || p.step : 'Actualizada ' + when(p.updated_at)) + (p.revision ? ' · versión ' + (p.revision + 1) : '') + (p.error ? ' · ' + p.error : ''))));
      }
    } catch (e) { list.textContent = ''; show(e.message); }
  }

  function section(title, text, open) {
    if (!text) return null;
    const d = el('details', open ? { open: '' } : {}, el('summary', {}, title), el('pre', {}, text));
    return d;
  }

  async function openPiece(id) {
    show('');
    const box = $('detail'); box.textContent = 'Cargando…'; view('detail');
    try {
      const p = await api('/pieces/' + id);
      box.textContent = '';
      const card = el('div', { class: 'card' },
        el('div', { class: 'row' }, el('h2', {}, p.topic || 'Tema a definir'), el('span', { class: 'pill' }, p.project_name)),
        el('div', { class: 'meta' }, 'Versión ' + (p.revision + 1) + ' · costo de IA US$ ' + p.cost_usd.toFixed(2)),
        el('h3', {}, 'Guion'), el('pre', {}, p.script || 'Todavía no hay guion.'),
        section('Control de calidad', p.review, true),
        section('Brief creativo', p.brief, false),
        section('Investigación', p.research, false));
      if (p.approvals.length) {
        card.append(el('h3', {}, 'Historial'));
        for (const a of p.approvals) card.append(el('div', { class: 'meta' }, when(a.decided_at) + ' · v' + (a.revision + 1) + ' · ' + ({ approved: 'Aprobada', changes_requested: 'Cambios pedidos', rejected: 'Rechazada' })[a.decision] + ' por ' + a.decided_by + (a.comment ? ': ' + a.comment : '')));
      }
      if (p.production.length) {
        const LABEL = { queued: 'En cola para producir', claimed: 'Produciendo el video', qa_passed: 'Video listo y con QA aprobado', qa_failed: 'Video hecho, pero el QA encontró problemas', failed: 'Falló la producción' };
        card.append(el('h3', {}, 'Video'));
        for (const j of p.production) card.append(el('div', { class: 'meta' }, (LABEL[j.status] || j.status) + (j.gos_content_id ? ' · ' + j.gos_content_id : '') + (j.error ? ' · ' + j.error : '')));
      }
      if (p.status === 'awaiting_approval') {
        const comment = el('textarea', { id: 'comment', rows: '3', placeholder: 'Si pedís cambios, escribí qué cambiar' });
        const decide = async (decision, btn) => {
          if (decision === 'changes_requested' && !comment.value.trim()) { show('Escribí qué querés cambiar.'); return; }
          btn.disabled = true;
          try {
            await api('/pieces/' + id + '/decision', { method: 'POST', body: JSON.stringify({ decision, comment: comment.value }) });
            show(decision === 'approved' ? 'Aprobada.' : decision === 'rejected' ? 'Rechazada.' : 'Listo: el guionista ya está trabajando en los cambios.', true);
            loadList();
          } catch (e) { show(e.message); btn.disabled = false; }
        };
        const ok = el('button', { class: 'ok' }, 'Aprobar');
        const ch = el('button', { class: 'warn' }, 'Pedir cambios');
        const no = el('button', { class: 'bad' }, 'Rechazar');
        ok.addEventListener('click', () => decide('approved', ok));
        ch.addEventListener('click', () => decide('changes_requested', ch));
        no.addEventListener('click', () => decide('rejected', no));
        card.append(el('label', { for: 'comment' }, 'Comentario'), comment, el('div', { class: 'actions' }, ok, ch, no));
      }
      box.append(el('div', { class: 'actions' }, el('button', { onclick: loadList }, '← Volver')), card);
    } catch (e) { box.textContent = ''; show(e.message); }
  }

  async function openCreate() {
    show(''); view('create');
    const sel = $('unit'); sel.textContent = '';
    try { for (const p of await api('/projects')) sel.append(el('option', { value: p.id }, p.name)); } catch (e) { show(e.message); }
  }

  $('enter').addEventListener('click', () => {
    state.org = $('org').value.trim(); state.token = $('token').value.trim();
    localStorage.setItem('bm.org', state.org); localStorage.setItem('bm.token', state.token);
    $('token').value = ''; show(''); loadList();
  });
  $('logout').addEventListener('click', logout);
  $('new').addEventListener('click', openCreate);
  $('createCancel').addEventListener('click', loadList);
  $('createGo').addEventListener('click', async () => {
    const body = { idempotencyKey: 'panel:' + crypto.randomUUID() };
    if ($('topic').value.trim()) body.topic = $('topic').value.trim();
    if ($('notes').value.trim()) body.notes = $('notes').value.trim();
    try {
      await api('/projects/' + $('unit').value + '/pieces', { method: 'POST', body: JSON.stringify(body) });
      $('topic').value = ''; $('notes').value = '';
      state.status = 'in_progress'; show('Pieza creada: los agentes ya están trabajando.', true); loadList();
    } catch (e) { show(e.message); }
  });
  $('today').addEventListener('click', async () => {
    const d = new Date(); const date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    try {
      const r = await api('/pieces/daily', { method: 'POST', body: JSON.stringify({ date }) });
      const n = r.filter((x) => x.created).length;
      show(n ? n + ' piezas nuevas en camino.' : 'Las piezas de hoy ya estaban pedidas.', true);
      state.status = 'in_progress'; loadList();
    } catch (e) { show(e.message); }
  });
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => { state.status = b.dataset.status; show(''); loadList(); }));

  if (state.org && state.token) loadList(); else view('login');
})();`;
