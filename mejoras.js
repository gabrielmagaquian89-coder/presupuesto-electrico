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
const K_VISTA = 'presupuestoEPAC_v1_vista', K_SOLO = 'presupuestoEPAC_v1_soloMios';
const esPropio = x => !!x && x.lista === 'propia';
let vista = localStorage.getItem(K_VISTA) === 'propia' ? 'propia' : 'epac';
let soloMios = localStorage.getItem(K_SOLO) === '1';

/* ---------- Estilos y diálogos ---------- */
const css = document.createElement('style');
css.textContent = `
dialog.dlg{border:1px solid var(--line);border-radius:8px;padding:16px;width:min(560px,94vw);color:var(--ink)}
dialog.dlg::backdrop{background:rgba(20,30,40,.55)}
dialog.dlg h3{margin:0 0 8px;color:var(--steel)}
.dlg .lista{display:grid;gap:6px;margin-top:10px;max-height:52vh;overflow:auto}
.dlg .pick{display:flex;justify-content:space-between;align-items:center;gap:10px;border:1px solid var(--line);border-radius:5px;padding:8px 10px;background:#fafbfd;cursor:pointer}
.dlg .pick:hover,.dlg .pick.sel{border-color:var(--blue);background:#e9f6ee}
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
  const fuente = soloMios ? precios.filter(esPropio) : precios;
  const l = fuente.filter(x => { const t = norm([x.codigo, x.seccion, x.n, x.nota].join(' ')); return (!esPropio(x) || String(x.n || '').trim()) && toks.every(k => t.includes(k)); }).slice(0, 80);
  el('pkLista').innerHTML = l.length ? l.map((x, i) => `
    <div class="pick${i === 0 ? ' sel' : ''}" data-id="${h(x.id)}">
      <div><strong>${h(x.codigo)}</strong> · ${h(x.n)}<div class="hint">${h(x.seccion)}${esPropio(x) ? ' · Mi lista' : ''}${x.cotizar ? ' · A cotizar' : ''}</div></div>
      <div class="der">${x.cotizar ? 'A cotizar' : money(x.p)}<div class="hint">${h(x.u)}</div></div>
    </div>`).join('') : `<p class="hint">${soloMios && !fuente.length ? 'Tu lista está vacía. Cargá tus ítems en la pestaña Precios, opción «Mi lista».' : 'Sin resultados. Probá con otra palabra o usá «Otro (a mano)».'}</p>`;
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


/* ---------- 5) Lista de precios propia por usuario ---------- */
// Los ítems propios viven en el mismo arreglo `precios` con lista:'propia'. Por eso se guardan en el
// dispositivo y se sincronizan con la nube igual que el resto (sync.js), sin tocar la lista EPAC.
function siguienteCodigo() {
  const n = precios.filter(esPropio).map(x => parseInt((/^M-(\d+)$/.exec(x.codigo) || [])[1], 10) || 0);
  return 'M-' + String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0');
}

// Selector de lista dentro de la pestaña de precios
const tabPrecios = document.querySelector('#tabs button[data-t="pPrecios"]');
if (tabPrecios) tabPrecios.textContent = 'Precios';
const tituloPrecios = document.querySelector('#pPrecios > h2');
const hintPrecios = document.querySelector('#pPrecios > p.hint');
const textoEPAC = { h2: tituloPrecios && tituloPrecios.textContent, hint: hintPrecios && hintPrecios.textContent };
const selWrap = document.createElement('div');
selWrap.className = 'no-print';
selWrap.style.margin = '8px 0';
selWrap.innerHTML = `
  <div class="bar" style="margin:0 0 6px">
    <button type="button" data-l="epac">Lista EPAC 11/2026</button>
    <button type="button" data-l="propia">Mi lista</button>
  </div>
  <label class="chk"><input type="checkbox" id="soloMios"> Usar solo mi lista en Cómputo y buscadores</label>`;
if (hintPrecios) hintPrecios.insertAdjacentElement('afterend', selWrap);

function pintarVista() {
  const propia = vista === 'propia';
  selWrap.querySelectorAll('button[data-l]').forEach(b => b.classList.toggle('pri', b.dataset.l === vista));
  document.querySelectorAll('#pPrecios .bar button').forEach(b => { if (/Restaurar|Importar/.test(b.textContent)) b.hidden = propia; });
  const aj = [...document.querySelectorAll('#pPrecios button')].find(b => /^Aplicar/.test(b.textContent.trim()));
  if (aj) aj.textContent = 'Aplicar a esta lista';
  const bs = el('btnNuevaSeccion'); if (bs) bs.hidden = !propia;
  if (tituloPrecios) tituloPrecios.textContent = propia ? 'Mi lista de precios' : textoEPAC.h2;
  if (hintPrecios) hintPrecios.textContent = propia
    ? 'Esta lista es solo tuya y se guarda en tu cuenta. Tiene las mismas secciones que la lista EPAC: elegí la sección y cargá tus ítems con precio neto sin IVA.'
    : textoEPAC.hint;
}
selWrap.querySelector('.bar').addEventListener('click', e => {
  const b = e.target.closest('button[data-l]'); if (!b) return;
  vista = b.dataset.l;
  try { localStorage.setItem(K_VISTA, vista); } catch (_) {}
  pintarVista(); dibujarPrecios();
});
el('soloMios').checked = soloMios;
el('soloMios').addEventListener('change', e => {
  soloMios = e.target.checked;
  try { localStorage.setItem(K_SOLO, soloMios ? '1' : '0'); } catch (_) {}
  dibujar();
});

// La tabla muestra solo la lista elegida; en "Mi lista" la sección es un desplegable
function decorarPrecios() {
  const propia = vista === 'propia';
  const tb = el('listaPrecios');
  const secs = [...new Set(precios.map(x => x.seccion).filter(Boolean))].sort();
  let visibles = 0;
  tb.querySelectorAll('tr.msg-vacio').forEach(r => r.remove());
  tb.querySelectorAll('tr[data-n]').forEach(tr => {
    const x = precios[tr.dataset.n]; if (!x) return;
    const mostrar = esPropio(x) === propia;
    tr.hidden = !mostrar;
    if (!mostrar) return;
    visibles++;
    const inp = esPropio(x) && tr.querySelector('input[data-f="seccion"]');
    if (inp) {
      const sel = document.createElement('select');
      sel.dataset.f = 'seccion'; sel.style.width = '150px';
      sel.innerHTML = (secs.includes(x.seccion) ? secs : [...secs, x.seccion]).map(s => `<option${s === x.seccion ? ' selected' : ''}>${h(s)}</option>`).join('');
      inp.replaceWith(sel);
    }
  });
  if (propia) {
    // se quita el mensaje original (habla de la lista EPAC) y se pone uno propio si no hay filas
    [...tb.children].forEach(tr => { if (!tr.dataset.n && !tr.classList.contains('msg-vacio')) tr.remove(); });
    if (!visibles) {
      const hayPropios = precios.some(esPropio);
      tb.insertAdjacentHTML('beforeend', `<tr class="msg-vacio"><td colspan="7" class="hint" style="padding:10px">${
        hayPropios ? 'No hay ítems para este filtro.' : 'Tu lista está vacía. Tocá <strong>+ Agregar ítem</strong> para cargar el primero.'}</td></tr>`);
    }
  }
}
const _dibujarPrecios = window.dibujarPrecios;
window.dibujarPrecios = function () { _dibujarPrecios(); decorarPrecios(); };
// Los filtros llaman a la función original directamente, así que se vuelve a decorar después
el('filtroTexto').addEventListener('input', decorarPrecios);
el('filtroSeccion').addEventListener('change', decorarPrecios);

// Agregar ítem: en "Mi lista" crea un ítem propio con código M-001, M-002…
window.agregarPrecio = function () {
  const sec = el('filtroSeccion').value || 'Varios';
  el('filtroTexto').value = '';
  const it = { id: 'CUSTOM-' + Date.now().toString(36), codigo: 'PROP', seccion: sec, n: '', u: 'unidad', p: 0, cotizar: false, nota: '' };
  if (vista === 'propia') {
    it.lista = 'propia';
    it.id = 'P-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    it.codigo = siguienteCodigo();
  }
  precios.unshift(it);
  dibujarPrecios();
  const f = document.querySelector('#listaPrecios tr[data-n]:not([hidden]) input[data-f="n"]');
  if (f) f.focus();
};

// Ajuste (%): solo sobre la lista que se está viendo
window.ajustar = function () {
  const a = num(el('ajuste').value);
  if (!a) return aviso('Ingresá un porcentaje.');
  const propia = vista === 'propia';
  precios.forEach(x => { if (!x.cotizar && esPropio(x) === propia) x.p = Math.round(x.p * (1 + a / 100)); });
  el('ajuste').value = ''; dibujarPrecios(); dibujar();
  aviso(`Ajuste del ${a}% aplicado a ${propia ? 'Mi lista' : 'la lista EPAC'}.`);
};

// Restaurar la base EPAC no borra los ítems propios
const _cargarEPACBase = window.cargarEPACBase;
window.cargarEPACBase = function () {
  const propios = precios.filter(esPropio);
  _cargarEPACBase();
  precios.push(...propios);
};

// Importar JSON EPAC: reemplaza solo la lista EPAC
const impViejo = el('impEPAC');
if (impViejo) {
  const impNuevo = impViejo.cloneNode(true);   // clonar saca el listener original
  impViejo.replaceWith(impNuevo);
  impNuevo.addEventListener('change', e => {
    const file = e.target.files[0]; if (!file) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const d = JSON.parse(fr.result);
        const arr = Array.isArray(d) ? d : (d.items || []);
        const nuevos = arr.map((it, idx) => ({
          id: it.codigo || it.id || ('IMP-' + idx), codigo: it.codigo || '', seccion: it.seccion || 'General',
          n: it.item || it.n || '', u: UNIDADES.includes(it.unidad || it.u) ? (it.unidad || it.u) : 'unidad',
          p: num(it.precio ?? it.p), cotizar: Boolean(it.cotizar), nota: it.nota || ''
        }));
        precios = [...nuevos, ...precios.filter(esPropio)];
        dibujarPrecios(); dibujar(); aviso('Tarifario EPAC importado.');
      } catch (_) { aviso('JSON inválido.'); }
    };
    fr.readAsText(file); e.target.value = '';
  });
}

// Abrir un presupuesto viejo restaura su lista de precios, pero nunca pisa tus ítems propios
const _aplicar = window.aplicar;
window.aplicar = function (d) {
  const propios = precios.filter(esPropio);
  _aplicar(d);
  if (propios.length || precios.some(esPropio)) {
    precios = precios.filter(x => !esPropio(x)).concat(propios);
    sincronizar(); dibujarPrecios(); dibujar();
  }
};

// Cómputo: solo ítems con nombre de tu lista (o todos, según la opción); el ítem ya elegido siempre se ve
const _celdaRubro = window.celdaRubro;
window.celdaRubro = function (r) {
  const todos = precios;
  precios = todos.filter(x => x.id === r.ref ||
    ((!soloMios || esPropio(x)) && !(esPropio(x) && !String(x.n || '').trim())));
  try { return _celdaRubro(r); } finally { precios = todos; }
};

// Nueva sección (solo en "Mi lista"): se crea con un primer ítem vacío para completar
const dlgTexto = crearDialogo('dlgTexto', `
  <h3 id="txTit"></h3>
  <label><span id="txEt"></span><input id="txIn" maxlength="60"></label>
  <div class="acc"><button type="button" id="txNo">Cancelar</button><button type="button" class="pri" id="txOk">Aceptar</button></div>`);
function pedirTexto(tit, et, ph) {
  return new Promise(resolve => {
    const inp = el('txIn');
    let hecho = false;
    const fin = v => { if (hecho) return; hecho = true; dlgTexto.close(); resolve(v); };
    el('txTit').textContent = tit; el('txEt').textContent = et;
    inp.placeholder = ph || ''; inp.value = '';
    el('txOk').onclick = () => fin(inp.value.trim());
    el('txNo').onclick = () => fin(null);
    inp.onkeydown = e => { if (e.key === 'Enter') fin(inp.value.trim()); };
    dlgTexto.oncancel = () => { hecho = true; resolve(null); };
    dlgTexto.showModal(); inp.focus();
  });
}
const btnItem = [...document.querySelectorAll('#pPrecios .bar button')].find(b => /Agregar ítem/.test(b.textContent));
if (btnItem) {
  const bs = document.createElement('button');
  bs.type = 'button'; bs.id = 'btnNuevaSeccion'; bs.textContent = '+ Nueva sección';
  bs.onclick = async () => {
    const nombre = await pedirTexto('Nueva sección', 'Nombre de la sección', 'Ej: Domótica, Iluminación LED…');
    if (!nombre) return;
    const existente = [...new Set(precios.map(x => x.seccion))].find(s => norm(s) === norm(nombre));
    const sec = existente || nombre;
    el('filtroTexto').value = '';
    precios.unshift({ id: 'P-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), codigo: siguienteCodigo(),
      seccion: sec, n: '', u: 'unidad', p: 0, cotizar: false, nota: '', lista: 'propia' });
    dibujarPrecios();                       // actualiza el filtro de secciones
    el('filtroSeccion').value = sec;
    dibujarPrecios();
    const f = document.querySelector('#listaPrecios tr[data-n]:not([hidden]) input[data-f="n"]');
    if (f) f.focus();
    aviso(existente ? `La sección «${sec}» ya existía: agregaste un ítem en ella.` : `Sección «${sec}» creada. Cargá su primer ítem.`);
  };
  btnItem.insertAdjacentElement('afterend', bs);
}

pintarVista();
dibujarPrecios();
dibujar();
