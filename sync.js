/* Presupuesto EPAC · Firebase (login + sincronización)
 * Se carga con: <script type="module" src="sync.js"></script> (después del script principal).
 * No modifica la lógica existente: envuelve guardarHistorial, borrarHist, guardarPrecios, guardar y cargar.
 * Si Firebase no carga (sin internet la primera vez), la app sigue funcionando en modo local.
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  getRedirectResult, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, setDoc, deleteDoc, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyATNm0m8PpkR0RrHR5mcAFRiM0mBC7jGZA",
  authDomain: "calculadora-presupuesto-7fd30.firebaseapp.com",
  projectId: "calculadora-presupuesto-7fd30",
  storageBucket: "calculadora-presupuesto-7fd30.firebasestorage.app",
  messagingSenderId: "910584024545",
  appId: "1:910584024545:web:ff7edaf73bfc99090f16a0",
  measurementId: "G-DK4FTNZ2M1"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch (_) { db = getFirestore(app); }

// Analytics (opcional; si falla no afecta a nada)
import("https://www.gstatic.com/firebasejs/10.14.1/firebase-analytics.js")
  .then(m => m.isSupported().then(ok => ok && m.getAnalytics(app)))
  .catch(() => {});

/* ---------- Estado y utilidades ---------- */
const KEY_UID = 'presupuestoEPAC_v1_uid';
let user = null;
let estado = '';
let unsubs = [];
let lastJSON = null;   // último JSON de precios que sabemos igual al de la nube (null = aún no se sincronizó)
let timerPrecios = null;

const el = id => document.getElementById(id);
const h = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const limpio = o => JSON.parse(JSON.stringify(o));
const info = t => { try { aviso(t); } catch (_) {} };
const uref = (...p) => doc(db, 'users', user.uid, ...p);

function errTxt(e) {
  const c = e && e.code || '';
  if (c.includes('permission-denied')) return 'Sin permisos: revisá las reglas de Firestore';
  if (c.includes('unavailable')) return 'Sin conexión';
  return 'Error de sincronización';
}
function errAuth(e) {
  const c = (e && e.code) || '';
  const m = {
    'auth/invalid-credential': 'Email o contraseña incorrectos.',
    'auth/wrong-password': 'Email o contraseña incorrectos.',
    'auth/user-not-found': 'Email o contraseña incorrectos.',
    'auth/email-already-in-use': 'Ese email ya tiene cuenta. Probá con Ingresar.',
    'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
    'auth/invalid-email': 'El email no es válido.',
    'auth/network-request-failed': 'Sin conexión a internet.',
    'auth/too-many-requests': 'Demasiados intentos. Esperá un momento.',
    'auth/operation-not-allowed': 'Ese método no está habilitado en Firebase Authentication.',
    'auth/unauthorized-domain': 'Este dominio no está autorizado en Firebase Authentication.'
  };
  return m[c] || ('Error: ' + (c || 'desconocido'));
}

/* ---------- Interfaz inyectada (no requiere cambios en el HTML) ---------- */
const css = document.createElement('style');
css.textContent = `
#cuenta{margin-left:auto;display:flex;align-items:center;gap:8px;font-size:.84rem;color:#fff;flex-wrap:wrap}
#cuenta button{background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.45);padding:5px 10px}
#cuenta button:hover{background:rgba(255,255,255,.22)}
#cuenta .cuenta-hint{opacity:.8}
#dlgLogin{border:1px solid var(--line);border-radius:8px;padding:18px;max-width:340px;width:92%;color:var(--ink)}
#dlgLogin::backdrop{background:rgba(20,30,40,.55)}
#dlgLogin h3{margin:0 0 4px;color:var(--steel)}
#dlgLogin label{margin-top:10px}
#dlgLogin .acc{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
#dlgLogin .acc button{flex:1}
#dlgLogin .sep{margin:12px 0 2px;text-align:center;color:var(--mute);font-size:.8rem}
#lgMsg{color:#a32;font-size:.84rem;min-height:1.2em;margin-top:8px}
`;
document.head.appendChild(css);

const cuenta = document.createElement('div');
cuenta.id = 'cuenta';
cuenta.className = 'no-print';
document.querySelector('header').appendChild(cuenta);

const dlg = document.createElement('dialog');
dlg.id = 'dlgLogin';
dlg.innerHTML = `
  <h3>Iniciar sesión</h3>
  <p class="hint" style="margin:0">Tus presupuestos, precios y borrador se sincronizan entre dispositivos.</p>
  <label>Email<input id="lgMail" type="email" autocomplete="username"></label>
  <label>Contraseña<input id="lgPass" type="password" autocomplete="current-password"></label>
  <div class="acc">
    <button type="button" class="pri" id="lgIngresar">Ingresar</button>
    <button type="button" id="lgCrear">Crear cuenta</button>
  </div>
  <div class="sep">o</div>
  <div class="acc"><button type="button" id="lgGoogle">Continuar con Google</button></div>
  <div class="acc"><button type="button" id="lgOlvide">Olvidé mi contraseña</button><button type="button" id="lgCerrar">Cerrar</button></div>
  <div id="lgMsg" role="alert"></div>`;
document.body.appendChild(dlg);

const msg = t => { el('lgMsg').textContent = t || ''; };
function pintarCuenta() {
  if (!user) {
    cuenta.innerHTML = `<span class="cuenta-hint">Modo local</span><button type="button" id="btnLogin">Iniciar sesión</button>`;
    el('btnLogin').onclick = () => { msg(''); dlg.showModal(); };
    return;
  }
  const corto = (user.email || user.displayName || 'cuenta').split('@')[0];
  cuenta.innerHTML = `<span title="${h(user.email || '')}">☁ ${h(estado || 'Conectado')} · ${h(corto)}</span><button type="button" id="btnLogout">Salir</button>`;
  el('btnLogout').onclick = () => signOut(auth);
}
function setEstado(t) { estado = t; pintarCuenta(); }

/* ---------- Autenticación ---------- */
async function conEmail(crear) {
  const mail = el('lgMail').value.trim(), pass = el('lgPass').value;
  if (!mail || !pass) return msg('Completá email y contraseña.');
  try {
    crear ? await createUserWithEmailAndPassword(auth, mail, pass) : await signInWithEmailAndPassword(auth, mail, pass);
    el('lgPass').value = ''; dlg.close();
  } catch (e) { msg(errAuth(e)); }
}
async function conGoogle() {
  const p = new GoogleAuthProvider();
  try { await signInWithPopup(auth, p); dlg.close(); }
  catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      try { await signInWithRedirect(auth, p); } catch (e2) { msg(errAuth(e2)); }
    } else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      msg(errAuth(e));
    }
  }
}
async function recuperar() {
  const mail = el('lgMail').value.trim();
  if (!mail) return msg('Ingresá tu email y volvé a tocar el botón.');
  try { await sendPasswordResetEmail(auth, mail); msg('Te enviamos un email para restablecer la contraseña.'); }
  catch (e) { msg(errAuth(e)); }
}
el('lgIngresar').onclick = () => conEmail(false);
el('lgCrear').onclick = () => conEmail(true);
el('lgGoogle').onclick = conGoogle;
el('lgOlvide').onclick = recuperar;
el('lgCerrar').onclick = () => dlg.close();
el('lgPass').addEventListener('keydown', e => { if (e.key === 'Enter') conEmail(false); });
getRedirectResult(auth).catch(e => info(errAuth(e)));

/* ---------- Historial: users/{uid}/presupuestos/{id} ---------- */
const normalizar = x => ({ ...x, upd: x.upd || parseInt(x.id, 36) || Date.now() });
async function subir(x) {
  if (!user) return;
  try { await setDoc(uref('presupuestos', x.id), limpio(normalizar(x))); }
  catch (e) { setEstado(errTxt(e)); }
}

function syncHistorial() {
  const uid = user.uid;
  let primero = true;
  const un = onSnapshot(collection(db, 'users', uid, 'presupuestos'), { includeMetadataChanges: true }, snap => {
    if (!user || user.uid !== uid) return;
    if (primero && snap.metadata.fromCache) { setEstado(navigator.onLine ? 'Conectando…' : 'Sin conexión'); return; } // espera al servidor
    const lista = snap.docs.map(d => d.data());
    if (primero) {
      primero = false;
      // Sube lo que sólo existe en este dispositivo
      const ids = new Set(lista.map(x => x.id));
      leerHistorial().filter(x => !ids.has(x.id)).forEach(x => { subir(x); lista.push(normalizar(x)); });
    }
    lista.sort((a, b) => (b.upd || 0) - (a.upd || 0));
    try { localStorage.setItem(HIST_KEY, JSON.stringify(lista.slice(0, 40))); } catch (_) {}
    if (el('pHist').classList.contains('on')) dibujarHistorial();
    setEstado(snap.metadata.hasPendingWrites ? 'Sincronizando…' : (snap.metadata.fromCache ? 'Sin conexión' : 'Sincronizado'));
  }, e => setEstado(errTxt(e)));
  unsubs.push(un);
}

const _guardarHistorial = window.guardarHistorial;
window.guardarHistorial = function () {
  _guardarHistorial();
  const hist = leerHistorial();
  if (!hist.length) return;
  hist[0].upd = Date.now();
  if (window.__nombreHist) hist[0].nombre = window.__nombreHist;
  try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); } catch (_) {}
  subir(hist[0]);
};
// mejoras.js avisa cuando cambia un presupuesto del historial (ej. nombre) para subirlo de nuevo
window.addEventListener('epac:hist-actualizado', e => { if (user && e.detail) subir(e.detail); });
const _borrarHist = window.borrarHist;
window.borrarHist = function (id) {
  _borrarHist(id);
  if (user) deleteDoc(uref('presupuestos', id)).catch(e => setEstado(errTxt(e)));
};

/* ---------- Lista de precios: users/{uid}/config/precios ---------- */
const jsonPrecios = () => JSON.stringify(precios);
const jsonBase = () => JSON.stringify(EPAC_BASE.items.map((it, idx) => ({
  id: it.codigo || ('EP-' + (idx + 1)), codigo: it.codigo || '', seccion: it.seccion || 'General',
  n: it.item, u: UNIDADES.includes(it.unidad) ? it.unidad : 'unidad', p: num(it.precio),
  cotizar: Boolean(it.cotizar), nota: it.nota || ''
})));

function aplicarPrecios(json) {
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr)) return;
    lastJSON = json;
    precios = arr;
    sincronizar(); dibujarPrecios(); dibujar();
  } catch (_) {}
}
async function pushPrecios() {
  if (!user || lastJSON === null) return;
  const cur = jsonPrecios();
  if (cur === lastJSON) return;
  lastJSON = cur;
  try { await setDoc(uref('config', 'precios'), { json: cur, upd: Date.now() }); }
  catch (e) { setEstado(errTxt(e)); }
}
function syncPrecios() {
  const uid = user.uid;
  let primero = true;
  const un = onSnapshot(doc(db, 'users', uid, 'config', 'precios'), { includeMetadataChanges: true }, snap => {
    if (!user || user.uid !== uid) return;
    if (primero && snap.metadata.fromCache) return;
    const remoto = snap.exists() ? snap.data() : null;
    if (primero) {
      primero = false;
      const local = jsonPrecios();
      lastJSON = local;
      if (remoto && remoto.json !== local) {
        if (local === jsonBase() ||
            confirm('La lista de precios de la nube es distinta a la de este dispositivo.\n\nAceptar = usar la de la nube.\nCancelar = subir la de este dispositivo.')) {
          aplicarPrecios(remoto.json);
        } else { lastJSON = remoto.json; pushPrecios(); }
      } else if (!remoto && local !== jsonBase()) {
        lastJSON = jsonBase(); pushPrecios();
      }
    } else if (remoto && !snap.metadata.hasPendingWrites && remoto.json !== lastJSON) {
      aplicarPrecios(remoto.json);
    }
  }, e => setEstado(errTxt(e)));
  unsubs.push(un);
}
const _guardarPrecios = window.guardarPrecios;
window.guardarPrecios = function () {
  _guardarPrecios();
  if (!user || lastJSON === null) return;
  clearTimeout(timerPrecios);
  timerPrecios = setTimeout(pushPrecios, 1500);
};

/* ---------- Borrador: users/{uid}/config/borrador ---------- */
const _guardar = window.guardar;
window.guardar = function () {
  _guardar();
  if (!user) return;
  const { campos, filas: f } = recolectar();
  setDoc(uref('config', 'borrador'), { json: JSON.stringify({ campos, filas: f }), upd: Date.now() })
    .then(() => info('Borrador guardado (también en la nube).'))
    .catch(e => setEstado(errTxt(e)));
};
const _cargar = window.cargar;
window.cargar = async function () {
  if (user) {
    try {
      const s = await getDoc(uref('config', 'borrador'));
      if (s.exists()) { aplicar(JSON.parse(s.data().json)); return info('Borrador cargado desde la nube.'); }
    } catch (_) { /* sin conexión: se usa el local */ }
  }
  _cargar();
};

/* ---------- Sesión ---------- */
function limpiarLocal() {
  // Otra cuenta usó este dispositivo: se evita mezclar sus datos con los de la nueva
  try {
    localStorage.removeItem(HIST_KEY);
    localStorage.removeItem(KEY);
    localStorage.removeItem(KEY + '_precios');
  } catch (_) {}
  precios = []; cargarEPACBase(); filas = []; dibujarPrecios(); dibujar();
}

onAuthStateChanged(auth, u => {
  unsubs.forEach(f => f()); unsubs = [];
  clearTimeout(timerPrecios);
  lastJSON = null; estado = ''; user = u;
  pintarCuenta();
  if (!u) return;
  const prev = localStorage.getItem(KEY_UID);
  if (prev && prev !== u.uid) limpiarLocal();
  try { localStorage.setItem(KEY_UID, u.uid); } catch (_) {}
  setEstado('Conectando…');
  syncHistorial();
  syncPrecios();
});
pintarCuenta();
