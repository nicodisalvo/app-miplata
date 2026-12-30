// Gastos compartidos de la casa, sincronizados con Firebase (API REST, sin librerías).
const API_KEY = 'AIzaSyDw9kYup0eLtP-l3wk_bpmJz1ha5lTURic';
const BASE = 'projects/smart-wallet-2bbc4/databases/(default)/documents';
const URL_DB = 'https://firestore.googleapis.com/v1/' + BASE;
const SOCIOS = {
  Zrma38VyKpe4kNLJqOYkXCDl9pI3: {nombre: 'Nico', color: '#8a6100', fondo: '#fff1b8'},
  RWzpkHeXQxdCy0HAyj9Gnvs5ohg1: {nombre: 'Luli', color: '#6b45a8', fondo: '#efe8fb'}
};
const CATS_BASE = ['Supermercado', 'Farmacia', 'Servicios', 'Alquiler', 'Otros'];

const leer = (k, def) => JSON.parse(localStorage.getItem(k) || 'null') || def;
const escribir = (k, v) => localStorage.setItem(k, JSON.stringify(v));
let sesion = leer('casaSesion', null);
let meses = leer('casaCache', {});
let pendientes = leer('casaPend', []);
let catsExtra = leer('casaCats', []);
let conf = leer('casaConf', {agregadas: [], borradas: [], nombres: {}});
let token = null, vence = 0, ocupado = false, repetir = false, estado = '';
let editCasa = null, catCasa = CATS_BASE[0], movsAbiertos = false, mesPedido = '';
const abiertasCasa = new Set();

async function pedir(url, opciones) {
  const r = await fetch(url, opciones);
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error((Array.isArray(datos) ? datos[0] : datos).error?.message || r.status);
    e.codigo = r.status;
    throw e;
  }
  return datos;
}

async function entrarCuenta(email, password) {
  const r = await pedir('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + API_KEY,
    {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email, password, returnSecureToken: true})});
  if (!SOCIOS[r.localId]) throw new Error('SIN_PERMISO');
  sesion = {uid: r.localId, refresh: r.refreshToken};
  token = r.idToken; vence = Date.now() + 3500000;
  escribir('casaSesion', sesion);
}

async function cabeceras() {
  if (!token || Date.now() > vence) {
    const r = await pedir('https://securetoken.googleapis.com/v1/token?key=' + API_KEY,
      {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: sesion.refresh})});
    token = r.id_token; vence = Date.now() + 3500000;
    sesion.refresh = r.refresh_token;
    escribir('casaSesion', sesion);
  }
  return {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'};
}

const aCampos = o => Object.fromEntries(Object.entries(o).map(([k, v]) =>
  [k, typeof v === 'number' ? {doubleValue: v} : {stringValue: v}]));
const deDoc = doc => ({
  id: doc.name.split('/').pop(),
  ...Object.fromEntries(Object.entries(doc.fields).map(([k, v]) =>
    [k, v.stringValue !== undefined ? v.stringValue : Number(v.doubleValue ?? v.integerValue)]))
});

async function enviarPendientes() {
  while (pendientes.length) {
    const op = pendientes[0];
    try {
      await pedir(`${URL_DB}/${op.col}/${op.id}`, {
        method: op.datos ? 'PATCH' : 'DELETE', headers: await cabeceras(),
        body: op.datos ? JSON.stringify({fields: aCampos(op.datos)}) : undefined
      });
    } catch (e) {
      if (e.codigo !== 403) throw e;          // sin señal u otro problema: se reintenta
      if (op.datos) { estado = 'No se pudo guardar un cambio: revisá las reglas de Firebase.'; throw e; }
    }
    pendientes.shift();
    escribir('casaPend', pendientes);
  }
}

async function traer(m) {
  const filtro = (op, v) => ({fieldFilter: {field: {fieldPath: 'fecha'}, op, value: {stringValue: v}}});
  const r = await pedir(URL_DB + ':runQuery', {method: 'POST', headers: await cabeceras(), body: JSON.stringify({structuredQuery: {
    from: [{collectionId: 'casa'}],
    where: {compositeFilter: {op: 'AND', filters: [filtro('GREATER_THAN_OR_EQUAL', m + '-01'), filtro('LESS_THAN_OR_EQUAL', m + '-31')]}}
  }})});
  meses[m] = r.filter(x => x.document).map(x => deDoc(x.document));
  const c = await pedir(URL_DB + '/casacats?pageSize=100', {headers: await cabeceras()});
  const docs = (c.documents || []).map(deDoc);
  catsExtra = docs.filter(x => x.id !== 'config').map(x => x.nombre);
  const guardada = docs.find(x => x.id === 'config');
  if (guardada) conf = JSON.parse(guardada.json);
  escribir('casaConf', conf);
  escribir('casaCache', meses);
  escribir('casaCats', catsExtra);
}

async function sincronizar() {
  if (!sesion) return;
  if (ocupado) { repetir = true; return; }
  ocupado = true;
  try {
    await enviarPendientes();
    await traer(clave());
    estado = '';
  } catch (e) {
    if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(e.message)) salir();
    else if (e.codigo === 403) estado = estado || 'Sin permiso: falta publicar las reglas en Firebase.';
    else estado = e.codigo ? 'Error al sincronizar: ' + e.message : 'Sin conexión.';
  }
  ocupado = false;
  pintarCasa();
  if (repetir) { repetir = false; sincronizar(); }
}

function salir() {
  sesion = null; token = null; revelada = false; meses = {}; pendientes = []; catsExtra = []; conf = {agregadas: [], borradas: [], nombres: {}};
  ['casaSesion', 'casaCache', 'casaPend', 'casaCats', 'casaConf'].forEach(k => localStorage.removeItem(k));
  pintarCasa();
}

// Lo que se ve: lo último descargado más lo que todavía no se envió.
function gastosDelMes(m) {
  const mapa = new Map((meses[m] || []).map(x => [x.id, x]));
  pendientes.filter(o => o.col === 'casa').forEach(o =>
    o.datos ? mapa.set(o.id, {id: o.id, ...o.datos}) : mapa.delete(o.id));
  return porFecha([...mapa.values()].filter(x => x.fecha.startsWith(m)));
}
// La configuración de categorías se comparte entera; lo pendiente de enviar tiene prioridad.
function configActual() {
  const op = pendientes.find(o => o.col === 'casacats' && o.id === 'config');
  return op ? JSON.parse(op.datos.json) : conf;
}
const todasLasCats = () => [...new Set([...CATS_BASE, ...catsExtra, ...configActual().agregadas,
  ...pendientes.filter(o => o.col === 'casacats' && o.datos.nombre).map(o => o.datos.nombre)])];
const categoriasCasa = () => todasLasCats().filter(id => !configActual().borradas.includes(id));
const nombreCat = id => configActual().nombres[id] || id;
const existeNombre = (n, menos) => categoriasCasa().some(id => id !== menos && nombreCat(id).toLowerCase() === n.toLowerCase());
function cambiarCats(cambio) {
  const c = JSON.parse(JSON.stringify(configActual()));
  cambio(c);
  conf = c;
  escribir('casaConf', conf);
  encolar({col: 'casacats', id: 'config', datos: {json: JSON.stringify(c)}});
  pintarCasa(); sincronizar();
}
function editarCat(id) {
  const nuevo = prompt('Nuevo nombre de la categoría', nombreCat(id))?.trim();
  if (!nuevo) return;
  if (existeNombre(nuevo, id)) return alert('Ya existe una categoría con ese nombre.');
  abiertasCasa.delete(id);
  cambiarCats(c => c.nombres[id] = nuevo);
}
function borrarCat(id) {
  if (!confirm('¿Borrar la categoría ' + nombreCat(id) + '? Los gastos ya cargados no se borran.')) return;
  abiertasCasa.delete(id);
  cambiarCats(c => c.borradas.push(id));
}
const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function filaCasa(x) {
  const socio = SOCIOS[x.uid] || {nombre: '?', color: '#555', fondo: '#eee'};
  const mio = x.uid === sesion.uid;
  const b = el(mio ? 'button' : 'div', 'f'), medio = el('span', 'medio', x.nota || nombreCat(x.cat));
  const quien = el('small', '', ' · ' + nombreCat(x.cat) + ' · ' + corta(x.fecha));
  const nombre = el('b', '', socio.nombre);
  nombre.style.color = socio.color;
  quien.prepend(nombre);
  medio.append(quien);
  const icono = el('span', 'i', socio.nombre[0]);
  icono.style.cssText = `background:${socio.fondo};color:${socio.color}`;
  b.append(icono, medio, el('span', '', plata(x.monto) + (mio ? ' ✎' : '')));
  if (mio) b.onclick = () => abrirCasa(x);
  return b;
}

function desplegar(abierto, abrir, cerrarlo, buscar) {
  const marco = d => [{height: '0px', opacity: 0}, {height: d.scrollHeight + 'px', opacity: 1}];
  if (!abierto) abrir();
  const dentro = buscar();
  dentro.style.overflow = 'hidden';
  if (!abierto) animar(dentro, marco(dentro)).onfinish = () => dentro.style.overflow = '';
  else animar(dentro, marco(dentro).reverse(), 260).onfinish = cerrarlo;
}

// La pestaña Casa solo aparece con sesión iniciada (o tras 5 toques en «Sueldo del mes»).
let revelada = false, toques = 0;
function mostrarCasa() {
  const visible = !!sesion || revelada;
  $('tabCasa').hidden = $('engranaje').hidden = !visible;
  $('tabAjustes').hidden = visible;
  if (!visible && vista === 'casa') document.querySelector('[data-v="inicio"]').click();
}
$('tituloSueldo').onclick = () => {
  if (++toques < 5 || sesion) return;
  toques = 0; revelada = true;
  mostrarCasa();
  $('tabCasa').click();
};

function pintarCasa() {
  mostrarCasa();
  $('entrar').hidden = !!sesion;
  $('panelCasa').hidden = !sesion;
  $('cuenta').hidden = !sesion;
  if (!sesion) return;
  const m = clave(), gastos = gastosDelMes(m), total = suma(gastos);
  $('quienSoy').textContent = 'Sesión de Casa: ' + SOCIOS[sesion.uid].nombre;
  $('totalCasa').textContent = plata(total);
  $('estadoCasa').textContent = [estado, pendientes.length ? pendientes.length + ' cambio(s) sin enviar.' : ''].join(' ').trim();
  $('socios').replaceChildren(...Object.entries(SOCIOS).map(([uid, s]) => {
    const caja = el('div'), nombre = el('small', '', s.nombre);
    caja.style.background = s.fondo;
    nombre.style.color = s.color;
    caja.append(nombre, el('strong', '', plata(suma(gastos.filter(x => x.uid === uid)))));
    return caja;
  }));

  const nombres = [...new Set([...categoriasCasa(), ...gastos.map(x => x.cat)])];
  $('catsCasa').replaceChildren(...nombres.map(n => {
    const items = gastos.filter(x => x.cat === n), usado = suma(items);
    const caja = el('div'), b = el('button', 'f'), medio = el('span', 'medio', nombreCat(n));
    const barra = el('span', 'barra'), r = el('i');
    caja.dataset.cat = n;
    r.style.width = 100 * usado / (total || 1) + '%';
    barra.append(r); medio.append(barra);
    b.append(el('span', 'i', nombreCat(n)[0].toUpperCase()), medio, el('span', '', plata(usado)));
    b.onclick = () => desplegar(abiertasCasa.has(n),
      () => { abiertasCasa.add(n); pintarCasa(); },
      () => { abiertasCasa.delete(n); pintarCasa(); },
      () => [...$('catsCasa').children].find(c => c.dataset.cat === n).querySelector('.items'));
    caja.append(b);
    if (abiertasCasa.has(n)) {
      const dentro = el('div', 'items');
      dentro.append(...items.map(filaCasa));
      if (!items.length) dentro.append(el('small', '', 'Sin gastos este mes.'));
      if (categoriasCasa().includes(n)) {
        const ed = el('button', 'link', 'Editar nombre'), bo = el('button', 'link rojo', 'Borrar categoría');
        ed.onclick = () => editarCat(n);
        bo.onclick = () => borrarCat(n);
        bo.style.marginLeft = '24px';
        dentro.append(el('br'), ed, bo);
      }
      caja.append(dentro);
    }
    return caja;
  }));

  $('verMovsCasa').textContent = (movsAbiertos ? '▾' : '▸') + ' Movimientos (' + gastos.length + ')';
  $('movsCasa').hidden = !movsAbiertos;
  $('movsCasa').replaceChildren(...gastos.map(filaCasa));
  if (!gastos.length) $('movsCasa').append(el('small', '', 'Todavía no hay gastos este mes.'));
  if (mesPedido !== m) { mesPedido = m; sincronizar(); }
}

function hojaCasa() {
  const nombres = categoriasCasa();
  if (catCasa && !nombres.includes(catCasa)) nombres.push(catCasa);
  chips('chipsCasa', nombres.map(n => [n, nombreCat(n)]), catCasa, v => { catCasa = v; hojaCasa(); });
}
function abrirCasa(x) {
  editCasa = x || null;
  catCasa = x ? x.cat : categoriasCasa()[0] || '';
  $('montoCasa').value = x ? x.monto.toLocaleString('es-AR') : '';
  $('notaCasa').value = x ? x.nota : '';
  const esteMes = clave() === hoy.getFullYear() + '-' + dos(hoy.getMonth() + 1);
  $('fechaCasa').value = x ? x.fecha : clave() + '-' + (esteMes ? dos(hoy.getDate()) : '01');
  $('eliminarCasa').hidden = !x;
  hojaCasa();
  $('hojaDeCasa').showModal();
}
function encolar(op) {
  pendientes = pendientes.filter(o => !(o.col === op.col && o.id === op.id));
  pendientes.push(op);
  escribir('casaPend', pendientes);
}

$('fCasa').onsubmit = e => {
  e.preventDefault();
  const monto = numero($('montoCasa').value);
  if (!monto) return alert('Ingresá un monto válido.');
  if (!catCasa) return alert('Creá una categoría primero.');
  const datos = {uid: sesion.uid, monto, cat: catCasa, nota: $('notaCasa').value.trim(), fecha: $('fechaCasa').value};
  encolar({col: 'casa', id: editCasa ? editCasa.id : nuevoId(), datos});
  ver = new Date(datos.fecha.slice(0, 7) + '-01T00:00');
  cerrar('hojaDeCasa'); pintar(); sincronizar();
};
$('eliminarCasa').onclick = () => {
  if (!confirm('¿Borrar este gasto de la casa?')) return;
  const id = editCasa.id;
  Object.values(meses).forEach(l => { const i = l.findIndex(x => x.id === id); if (i >= 0) l.splice(i, 1); });
  encolar({col: 'casa', id});
  cerrar('hojaDeCasa'); pintarCasa(); sincronizar();
};
$('cancelarCasa').onclick = () => cerrar('hojaDeCasa');
$('nuevaCasa').onclick = () => { $('fCatCasa').hidden = !$('fCatCasa').hidden; entrar($('fCatCasa'), 0, 12); };
$('fCatCasa').onsubmit = e => {
  e.preventDefault();
  const nombre = $('nombreCasa').value.trim();
  if (!nombre || existeNombre(nombre)) return alert('Esa categoría ya existe o está vacía.');
  $('nombreCasa').value = '';
  $('fCatCasa').hidden = true;
  cambiarCats(c => c.agregadas.push(todasLasCats().includes(nombre) ? nuevoId() : nombre) && (c.nombres[c.agregadas.at(-1)] = nombre));
};
$('verMovsCasa').onclick = () => desplegar(movsAbiertos,
  () => { movsAbiertos = true; pintarCasa(); },
  () => { movsAbiertos = false; pintarCasa(); },
  () => $('movsCasa'));
$('entrar').onsubmit = async e => {
  e.preventDefault();
  $('errorEntrar').textContent = 'Entrando…';
  try {
    await entrarCuenta($('email').value.trim(), $('clave').value);
    $('clave').value = $('errorEntrar').textContent = '';
    mesPedido = '';
    pintarCasa();
  } catch (err) {
    $('errorEntrar').textContent = /INVALID|EMAIL_NOT_FOUND|MISSING/.test(err.message) ? 'Email o contraseña incorrectos.'
      : err.message === 'SIN_PERMISO' ? 'Ese usuario no está autorizado.' : 'No se pudo entrar: ' + err.message;
  }
};
$('salir').onclick = () => {
  if (confirm(pendientes.length ? 'Hay cambios sin enviar que se van a perder. ¿Cerrar sesión?' : '¿Cerrar la sesión de Casa?')) salir();
};

// Mientras la pestaña Casa está a la vista, se actualiza sola.
setInterval(() => { if (vista === 'casa' && !document.hidden) sincronizar(); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(); });
addEventListener('online', sincronizar);
pintarCasa();
sincronizar();
