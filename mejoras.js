/* Presupuesto EPAC · mejoras de uso (no requiere Firebase ni sesión)
 * Se carga con: <script type="module" src="mejoras.js"></script> (después del script principal).
 *  1) Al "Guardar en historial" pide un nombre para el presupuesto.
 *  2) Botón "Abrir presupuesto": buscador de presupuestos guardados.
 *  3) Historial con buscador y nombre.
 *  4) Cómputo: botón "Buscar y agregar" y lupa 🔍 en cada fila para buscar ítems EPAC.
 */
const el = id => document.getElementById(id);
const h = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const campo = k => (document.querySelector(`[data-k="${k}"]`) || {}).value || '';

/* ---------- Estilos y diálogos ---------- */
const css = document.createElement('style');
css.textContent = `
dialog.dlg{border:1px solid var(--line);border-radius:8px;padding:16px;width:min(560px,94vw);color:var(--ink)}
dialog.dlg::backdrop{background:rgba(20,30,40,.55)}
dialog.dlg h3{margin:0 0 8px;color:var(--steel)}
.dlg .lista{display:grid;gap:6px;margin-top:10px;max-height:52vh;overflow:auto}
.dlg .pick{display:flex;justify-content:space-between;align-items:center;gap:10px;border:1px solid var(--line);border-radius:5px;padding:8px 10px;background:#fafbfd;cursor:pointer}
.dlg .pick:hover,.dlg .pick.sel{border-color:var(--blue);background:#edf3fa}
.dlg .pick .der{white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums}
.dlg .acc{display:flex;gap:6px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap}
.btn-buscar{padding:3px 6px;margin-right:3px}
#histBuscar{margin-bottom:8px}
`;
document.head.appendChild(css);

function crearDialogo(id, html) {
  const d = document.createElement('dialog');
  d.id = id; d.className = 'dlg no-print'; d.innerHTML = html;
  document.body.appendChild(d);
  return d;
}
const dlgNombre = crearDialogo('dlgNombre', `
  <h3>Guardar presupuesto</h3>
  <label>Nombre<input id="nmIn" placeholder="Ej: Casa García · Barrio Jardín"></label>
  <div class="acc"><button type="button" id="nmNo">Cancelar</button><button type="button" class="pri" id="nmOk">Guardar</button></div>`);
const dlgAbrir = crearDialogo('dlgAbrir', `
  <h3>Abrir presupuesto</h3>
  <input id="abQ" type="search" placeholder="Buscar por nombre, cliente, N.º, dirección…" autocomplete="off">
  <div class="lista" id="abLista"></div>
  <div class="acc"><button type="button" id="abCerrar">Cerrar</button></div>`);
const dlgPick = crearDialogo('dlgPick', `
  <h3 id="pkTitulo">Buscar ítem</h3>
  <input id="pkQ" type="search" placeholder="Código, palabra o sección. Ej: 21-09, pilar, tablero…" autocomplete="off">
  <div class="lista" id="pkLista"></div>
  <div class="acc"><button type="button" id="pkOtro">Otro (a mano)</button><button type="button" id="pkCerrar">Cancelar</button></div>`);

/* ---------- 1) Guardar con nombre ---------- */
function pedirNombre(sug) {
  return new Promise(resolve => {
    const inp = el('nmIn');
    let hecho = false;
    const fin = v => { if (hecho) return; hecho = true; dlgNombre.close(); resolve(v); };
    inp.value = sug;
    el('nmOk').onclick = () => fin(inp.value.trim() || sug);
    el('nmNo').onclick = () => fin(null);
    inp.onkeydown = e => { if (e.key === 'Enter') fin(inp.value.trim() || sug); };
    dlgNombre.oncancel = () => { hecho = true; resolve(null); };   // tecla Esc
    dlgNombre.showModal(); inp.focus(); inp.select();
  });
}
function sugerencia() {
  const cli = campo('cliente'), ub = campo('ubicacion');
  return cli ? cli + (ub ? ' · ' + ub : '') : 'Presupuesto ' + (campo('nro') || '');
}

const barra = document.querySelector('.bar.no-print');
const btnGuardar = barra && barra.querySelector('button[onclick="guardarHistorial()"]');
if (btnGuardar) {
  btnGuardar.removeAttribute('onclick');
  btnGuardar.onclick = async () => {
    const nombre = await pedirNombre(sugerencia());
    if (nombre === null) return;
    window.__nombreHist = nombre;
    try { window.guardarHistorial(); } finally { window.__nombreHist = null; }
    // Si sync.js no puso el nombre (sin sesión o versión vieja), se lo agrega acá
    const hist = leerHistorial(), it = hist[0];
    if (it && !it.nombre) {
      it.nombre = nombre;
      try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); } catch (_) {}
      window.dispatchEvent(new CustomEvent('epac:hist-actualizado', { detail: it }));
    }
    if (el('pHist').classList.contains('on')) dibujarHistorial();
    aviso(`Guardado en historial: ${nombre}`);
  };
  const btnAbrir = document.createElement('button');
  btnAbrir.type = 'button'; btnAbrir.textContent = 'Abrir presupuesto';
  btnAbrir.onclick = abrirBuscador;
  btnGuardar.insertAdjacentElement('afterend', btnAbrir);
}

/* ---------- 2) y 3) Buscar presupuestos guardados ---------- */
function filtrarHist(q) {
  const toks = norm(q).split(/\s+/).filter(Boolean);
  return leerHistorial()
    .slice().sort((a, b) => (b.upd || parseInt(b.id, 36) || 0) - (a.upd || parseInt(a.id, 36) || 0))
    .filter(x => { const t = norm([x.nombre, x.nro, x.cliente, x.ubicacion, x.fecha].join(' ')); return toks.every(k => t.includes(k)); });
}
const titulo = x => x.nombre || x.cliente || 'Sin nombre';
const detalle = x => [x.nro && 'N.º ' + x.nro, x.cliente && x.cliente !== titulo(x) ? x.cliente : '', x.ubicacion, x.fecha].filter(Boolean).join(' · ');

function pintarAbrir() {
  const l = filtrarHist(el('abQ').value);
  el('abLista').innerHTML = l.length ? l.map(x => `
    <div class="pick" data-id="${h(x.id)}">
      <div><strong>${h(titulo(x))}</strong><div class="hint">${h(detalle(x))}</div></div>
      <div class="der"><strong>${money(x.total)}</strong></div>
    </div>`).join('') : `<p class="hint">No hay presupuestos que coincidan.</p>`;
}
function abrirBuscador() { el('abQ').value = ''; pintarAbrir(); dlgAbrir.showModal(); setTimeout(() => el('abQ').focus(), 0); }
el('abQ').addEventListener('input', pintarAbrir);
el('abQ').addEventListener('keydown', e => { if (e.key === 'Enter') { const p = el('abLista').querySelector('.pick'); if (p) p.click(); } });
el('abLista').addEventListener('click', e => {
  const p = e.target.closest('.pick'); if (!p) return;
  dlgAbrir.close(); abrirHist(p.dataset.id);
});
el('abCerrar').onclick = () => dlgAbrir.close();

// Pestaña Historial: con nombre y buscador
const histBuscar = document.createElement('input');
histBuscar.type = 'search'; histBuscar.id = 'histBuscar'; histBuscar.placeholder = 'Buscar por nombre, cliente, N.º, dirección…';
el('histList').insertAdjacentElement('beforebegin', histBuscar);
histBuscar.addEventListener('input', () => dibujarHistorial());
window.dibujarHistorial = function () {
  const l = filtrarHist(histBuscar.value);
  el('histList').innerHTML = l.length ? l.map(x => `
    <div class="hist-item">
      <div><strong>${h(titulo(x))}</strong> <span class="hint">${h(detalle(x))}</span></div>
      <div style="display:flex;gap:6px;align-items:center">
        <strong>${money(x.total)}</strong>
        <button type="button" onclick="abrirHist('${h(x.id)}')">Abrir</button>
        <button type="button" class="del" onclick="borrarHist('${h(x.id)}')">✕</button>
      </div>
    </div>`).join('') : `<p class="hint">${leerHistorial().length ? 'No hay presupuestos que coincidan.' : 'Todavía no hay presupuestos guardados.'}</p>`;
};

/* ---------- 4) Cómputo: buscar ítems EPAC ---------- */
let pickCb = null;
function abrirPicker(cb, tit) {
  pickCb = cb;
  el('pkTitulo').textContent = tit;
  el('pkQ').value = '';
  pintarPicker();
  dlgPick.showModal();
  setTimeout(() => el('pkQ').focus(), 0);
}
function pintarPicker() {
  const toks = norm(el('pkQ').value).split(/\s+/).filter(Boolean);
  const l = precios.filter(x => { const t = norm([x.codigo, x.seccion, x.n, x.nota].join(' ')); return toks.every(k => t.includes(k)); }).slice(0, 80);
  el('pkLista').innerHTML = l.length ? l.map((x, i) => `
    <div class="pick${i === 0 ? ' sel' : ''}" data-id="${h(x.id)}">
      <div><strong>${h(x.codigo)}</strong> · ${h(x.n)}<div class="hint">${h(x.seccion)}${x.cotizar ? ' · A cotizar' : ''}</div></div>
      <div class="der">${x.cotizar ? 'A cotizar' : money(x.p)}<div class="hint">${h(x.u)}</div></div>
    </div>`).join('') : `<p class="hint">Sin resultados. Probá con otra palabra o usá «Otro (a mano)».</p>`;
}
el('pkQ').addEventListener('input', pintarPicker);
el('pkQ').addEventListener('keydown', e => { if (e.key === 'Enter') { const p = el('pkLista').querySelector('.pick'); if (p) p.click(); } });
el('pkLista').addEventListener('click', e => {
  const p = e.target.closest('.pick'); if (!p) return;
  const it = precios.find(x => x.id === p.dataset.id);
  dlgPick.close(); if (it && pickCb) pickCb(it);
});
el('pkOtro').onclick = () => { dlgPick.close(); if (pickCb) pickCb(null); };
el('pkCerrar').onclick = () => dlgPick.close();

function sectorDe(it) {
  const s = it.seccion || '';
  if (SECTORES.includes(s)) return s;
  if (/^Compuestos (embutidos|exterior|cable canal)/.test(s)) return 'Compuestos';
  if (/^Compuestos acometidas/.test(s)) return 'Acometida y Tableros';
  return 'Varios';
}
function enfocarUltimaFila() {
  const tr = el('filas').lastElementChild;
  const q = tr && tr.querySelector('input[data-f="q"]');
  if (q) { tr.scrollIntoView({ block: 'center' }); q.focus(); q.select(); }
}

// Botón "Buscar y agregar" junto a "+ Agregar fila"
const btnAgregar = document.querySelector('#p3 button[onclick="agregar()"]');
if (btnAgregar) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'pri'; b.textContent = '🔍 Buscar y agregar';
  b.onclick = () => abrirPicker(it => {
    if (it) filas.push({ s: sectorDe(it), i: it.n, u: it.u, q: 1, p: it.p, a: false, ref: it.id, sm: false, m: false });
    else { agregar(); filas[filas.length - 1].m = true; }
    dibujar(); enfocarUltimaFila();
  }, 'Buscar y agregar ítem');
  btnAgregar.insertAdjacentElement('afterend', b);
}

// Lupa 🔍 en cada fila (se vuelve a poner cada vez que se redibuja la tabla)
function decorarFilas() {
  document.querySelectorAll('#filas tr').forEach(tr => {
    const td = tr.querySelector('.col-act');
    if (!td || td.querySelector('.btn-buscar')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-buscar'; b.title = 'Buscar ítem EPAC'; b.textContent = '🔍';
    b.dataset.buscar = tr.dataset.n;
    td.insertBefore(b, td.firstChild);
  });
}
const _dibujar = window.dibujar;
window.dibujar = function () { _dibujar(); decorarFilas(); };
el('filas').addEventListener('click', e => {
  if (e.target.dataset.buscar === undefined) return;
  const r = filas[parseInt(e.target.dataset.buscar, 10)];
  if (!r) return;
  abrirPicker(it => {
    if (it) { r.ref = it.id; r.m = false; }
    else { r.ref = ''; r.cot = false; r.m = true; }
    dibujar();
  }, 'Buscar ítem para esta fila');
});
decorarFilas();
