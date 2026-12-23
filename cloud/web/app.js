import {avenues, demo, focusPoint, pin, setPath, setTraffic, setUpMap, showAvenue} from './map.js';
import {distance, duration, meters, playback} from './trip.js';
import {bindSearch} from './search.js';

const $ = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);
function icon(name) {
  const el = document.createElementNS('http://www.w3.org/2000/svg','svg');
  el.setAttribute('class','ico');
  el.setAttribute('aria-hidden','true');
  const use = document.createElementNS(el.namespaceURI,'use');
  use.setAttribute('href','/vendor/icons.svg#'+name);
  el.append(use);
  return el;
}
all('[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)));
function text(id, value) { $(id).textContent = value; }
function show(id, visible) { $(id).hidden = !visible; }
let toastTimer;
function toast(message) {
  text('toast',message);
  show('toast',true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>show('toast',false),5000);
}
function question(title, body, action, proceed, discard) {
  text('confirmTitle',title);
  text('confirmBody',body);
  text('confirmAction',action);
  $('confirmAction').onclick = () => { $('confirm').close(); proceed(); };
  show('discard',Boolean(discard));
  $('discard').onclick = () => { $('confirm').close(); discard(); };
  $('confirm').showModal();
}
all('[data-close]').forEach(b=>b.onclick = () => b.closest('dialog').close());
const mobile = () => matchMedia('(max-width:760px)').matches;
let user = null, tab = 'explore', historyKind = 'real', historyVersion = 0;
let simulation = false, active = null, plan = null, version = 0, picking = null;
let places = {}, signals = [], avenue = 0;
const pending = new Map();
const sessions = 'BroadcastChannel' in window ? new BroadcastChannel('vesmove-session') : null;

async function api(url, body, method = body ? 'POST' : 'GET') {
  const owner = user;
  const headers = {'Content-Type':'application/json'};
  if (owner) headers['X-VesMove-Account'] = owner.id;
  let response;
  try {
    response = await fetch(url, {method, headers, body:body && JSON.stringify(body), signal:AbortSignal.timeout(32000)});
  } catch { throw Error('No se pudo conectar. Comprueba la conexión e inténtalo de nuevo.'); }
  const data = await response.json().catch(()=>({}));
  if (owner !== user) throw Error('La sesión ha cambiado.');
  if (response.status === 401 && owner) clearSession();
  if (!response.ok) throw Error(typeof data.detail === 'string' ? data.detail : 'Servicio no disponible. Inténtalo de nuevo.');
  return data;
}

function fold(closed) {
  $('panel').hidden = closed;
  $('collapse').setAttribute('aria-expanded',String(!closed));
  $('collapse').setAttribute('aria-label',closed?'Mostrar panel':'Ocultar panel');
  $('sheet').scrollTop = 0;
}
$('collapse').onclick = () => fold(!$('panel').hidden);

function enter(next, simulator = false) {
  if (active) { toast('Finaliza el recorrido antes de cambiar de panel.'); return false; }
  if ((simulator || next === 'history') && !user) {
    authenticate(()=>enter(next,simulator), simulator);
    return false;
  }
  picking = null;
  show('pickHint',false);
  document.body.classList.remove('picking');
  if (simulation !== simulator || next !== 'routes') {
    clearSignals();
    invalidate();
    setTraffic();
    if (simulation !== simulator) resetPlaces();
  }
  tab = next;
  simulation = simulator;
  all('[data-tab]').forEach(button => {
    const selected = button.dataset.tab === tab;
    button.setAttribute('aria-pressed',String(selected));
    show(button.dataset.tab,selected);
  });
  fold(false);
  showAvenue(next === 'explore' ? avenue : -1,false);
  for (const id of ['origin','destination']) mark(id, next === 'routes' ? places[id] : null);
  $('simulator').replaceChildren(icon(simulator?'arrow-left':'play'),simulator?'Salir del simulador':'Simulador');
  show('simulation',simulator);
  show('gps',!simulator);
  if (next === 'routes') {
    text('mode',simulator?'TRÁFICO EXPERIMENTAL':'NAVEGACIÓN GPS');
    text('routeTitle',simulator?'Simular recorrido':'Cómo llegar');
    text('notice',simulator?'Tráfico estimado para el horario seleccionado. Los semáforos virtuales solo se aplican sobre la ruta.':
      'Elige puntos en el mapa o busca por nombre. Para navegar, usa tu ubicación como origen.');
  }
  if (next === 'history') loadHistory();
  return true;
}
all('[data-tab]').forEach(button => button.onclick = () => enter(button.dataset.tab));

let register = false, afterAuth;
function authMode(create) {
  register = create;
  text('authTitle',create?'Crear cuenta':'Iniciar sesión');
  text('submit',create?'Crear cuenta':'Iniciar sesión');
  text('toggleAuth',create?'Ya tengo una cuenta':'Crear una cuenta');
  $('credentials').elements.password.autocomplete = create?'new-password':'current-password';
  text('authError','');
}
function authenticate(action, simulator = false) {
  afterAuth = action;
  authMode(false);
  $('credentials').reset();
  text('authReason',simulator?'Inicia sesión para usar el simulador y guardar tus recorridos.':
    'Usa el mismo correo en la web y en Android para consultar tus rutas.');
  $('auth').showModal();
}
$('toggleAuth').onclick = () => authMode(!register);
$('auth').onclose = () => $('credentials').reset();
function updateUser(account) {
  user = account;
  text('userLabel',account?.email.split('@')[0] || 'Iniciar sesión');
  text('email',account?.email || '');
  if (account) flushPending();
}
function clearSession() {
  historyVersion++;
  historyKind = 'real';
  all('[data-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kind===historyKind)));
  $('entries').replaceChildren();
  ['profile','confirm','signal'].forEach(id=>$(id).close());
  updateUser(null);
  stop();
  resetPlaces();
  $('search').value = '';
  document.querySelector('.clear').hidden = true;
  pin('gps',null);
  enter('explore');
}
$('credentials').onsubmit = async e => {
  e.preventDefault();
  const form = e.currentTarget;
  $('submit').disabled = $('toggleAuth').disabled = true;
  text('authError','');
  try {
    const data = await api(register?'/auth/register':'/auth/login',Object.fromEntries(new FormData(form)));
    updateUser(data);
    sessions?.postMessage('login');
    const proceed = $('auth').open && afterAuth;
    $('auth').close();
    if (proceed) proceed();
  } catch (err) { text('authError',err.message); }
  finally { $('submit').disabled = $('toggleAuth').disabled = false; }
};
$('account').onclick = () => user ? $('profile').showModal() : authenticate();
$('myTrips').onclick = () => { $('profile').close(); enter('history'); };
$('logout').onclick = async () => {
  $('profile').close();
  async function logout() {
    try { await api('/auth/logout',{}); clearSession(); sessions?.postMessage('logout'); toast('Sesión cerrada.'); }
    catch (err) { toast(err.message); }
  }
  if (active) question('Cerrar sesión','Se descartará el recorrido en curso.','Cerrar sesión',logout);
  else logout();
};

async function openSimulator(withDemo) {
  if (!user) { authenticate(()=>openSimulator(withDemo),true); return; }
  if (active) { toast('Finaliza el recorrido primero.'); return; }
  const before = version;
  try {
    const status = await api('/simulation/status');
    if (before !== version || !enter('routes',true)) return;
    $('day').value = status.dia;
    $('hour').value = String(status.hora);
    if (withDemo) {
      setPlace('origin', demo[0]);
      setPlace('destination', demo[1]);
      focusPoint(avenues[0],13.3);
    }
  } catch (err) { toast(err.message); }
}
$('simulator').onclick = () => simulation ? enter('explore') : openSimulator(false);
$('demo').onclick = () => openSimulator(true);
for (let h=0; h<24; h++) $('hour').add(new Option(String(h).padStart(2,'0')+':00',String(h)));
for (const option of $('speed').options) { option.value = option.text; option.text += '×'; }
for (const id of ['day','hour']) $(id).onchange = () => { invalidate(); setTraffic(); };

avenues.forEach((p,i) => {
  const button = document.createElement('button');
  button.append(icon('signpost'),p.name,icon('chevron-right'));
  button.setAttribute('aria-current',String(i===0));
  button.onclick = () => {
    avenue = i;
    all('#avenues button').forEach(b=>b.setAttribute('aria-current',String(b===button)));
    if (mobile()) fold(true);
    showAvenue(i);
  };
  $('avenues').append(button);
});

function invalidate() {
  version++;
  plan = null;
  setPath([]);
  show('summary',false);
  show('progress',false);
  show('calculate',true);
  $('calculate').disabled = false;
  show('start',false);
  show('live',false);
  pin('car',null);
}
function mark(id,p) { pin(id,p,id==='origin'?'':'end',id==='origin'?'Origen':'Destino'); }
function setPlace(id,p) {
  invalidate();
  places[id] = p;
  $(id).value = p?.name || '';
  mark(id,p);
}
function resetPlaces() {
  setPlace('origin',null);
  setPlace('destination',null);
}
$('reset').onclick = () => { resetPlaces(); clearSignals(); };
$('swap').onclick = () => {
  const {origin,destination} = places;
  setPlace('origin',destination);
  setPlace('destination',origin);
};
bindSearch($('search'),p=>{
  if (!enter('routes')) return;
  setPlace('destination',p);
  focusPoint(p,15);
  $('search').value='';
  document.querySelector('.clear').hidden = true;
},()=>{});
for (const id of ['origin','destination']) bindSearch($(id),p=>{
  setPlace(id,p);
  focusPoint(p,15);
},()=>{
  places[id]=null;
  mark(id,null);
  invalidate();
});

function pick(id) {
  picking = id;
  if (mobile()) fold(Boolean(id));
  document.body.classList.toggle('picking',!!id);
  show('pickHint',!!id);
  $('pickHint').querySelector('span').textContent = 'Marca el '+({origin:'origen',destination:'destino',signal:'semáforo'}[id])+' en el mapa';
}
all('[data-pick]').forEach(b=>b.onclick=()=>pick(b.dataset.pick));
$('pickHint').onclick = ()=>pick(null);
$('addSignal').onclick = ()=> signals.length < 100 ? pick('signal') : toast('Se permiten hasta 100 semáforos.');
function clearSignals() {
  signals.forEach((_,i)=>pin('signal'+i,null));
  signals = [];
  show('clearSignals',false);
}
$('clearSignals').onclick = ()=>{ clearSignals(); invalidate(); };
setUpMap(p=>{
  if (active || tab === 'history') return;
  const field = picking;
  pick(null);
  if (field === 'signal' && simulation) {
    $('signal').showModal();
    $('cycle').onsubmit = e => {
      e.preventDefault();
      invalidate();
      const cycle = Object.fromEntries([...new FormData(e.target)].map(([k,v])=>[k,Number(v)]));
      pin('signal'+signals.length,p,'signal');
      signals.push({lat:p.lat,lon:p.lon,...cycle});
      show('clearSignals',true);
      $('signal').close();
    };
    return;
  }
  if (tab === 'explore') enter('routes');
  setPlace(field || (places.destination && !places.origin ? 'origin' : 'destination'),p);
});

function locationPoint(location) {
  return {lat:location.coords.latitude,lon:location.coords.longitude,name:'Mi ubicación'};
}
function getGPS() {
  return new Promise((resolve,reject)=>{
    if (!navigator.geolocation) return reject(Error('Tu navegador necesita HTTPS para usar el GPS.'));
    navigator.geolocation.getCurrentPosition(location=>resolve(locationPoint(location)),
      ()=>reject(Error('Activa el permiso de ubicación o elige un punto en el mapa.')),
      {enableHighAccuracy:true,timeout:12000,maximumAge:5000});
  });
}
async function locate(origin) {
  const before = version;
  try {
    const point = await getGPS();
    if (version !== before) return;
    if (origin) setPlace('origin',point);
    pin('gps',point,'gps');
    focusPoint(point,15);
  } catch (err) { toast(err.message); }
}
$('gps').onclick = ()=>locate(true);
$('locate').onclick = ()=>locate(false);

$('calculate').onclick = async () => {
  const {origin,destination} = places;
  if (!origin || !destination || meters(origin,destination) < 10) {
    toast('Elige un origen y un destino distintos.'); return;
  }
  invalidate();
  const request = version;
  $('calculate').disabled = true;
  text('notice','Calculando el recorrido…');
  try {
    const input = {origen:origin,destino:destination};
    if (simulation) {
      if (!user) throw Error('Inicia sesión para simular.');
      await api('/simulation/select',{activo:true,dia:$('day').value,hora:Number($('hour').value)});
      if (request !== version) return;
      input.semaforos = signals;
      api('/traffic-map').then(fc=>{if(request===version) setTraffic(fc);}).catch(()=>{});
    }
    const data = await api(simulation?'/simulation/trip':'/routes/optimize',input);
    if (request !== version) return;
    const route = data.rutas[data.recomendada];
    if (!route?.geometria?.coordinates?.length || !(route.tiempo_estimado_s > 0 && route.distancia_m > 0)) {
      throw Error('No hay un recorrido disponible entre estos puntos.');
    }
    plan = route;
    setPath(route.geometria.coordinates);
    show('summary',true);
    text('distance',distance(route.distancia_m));
    text('duration',duration(route.tiempo_estimado_s));
    text('details',simulation ? (route.fuente_ruta==='local'?'Mapa local · ':'')+route.eventos.length+' semáforos en ruta · '+Math.round(route.espera_virtual_s)+' s de espera' : 'Tiempo estimado en auto');
    show('calculate',false);
    show('start',true);
    text('start',simulation?'Iniciar simulación':'Iniciar navegación');
    text('notice',simulation?'Verde indica tráfico fluido y rojo, congestión.':'Ruta orientativa. Respeta las señales de tránsito.');
    $('start').scrollIntoView({block:'nearest'});
  } catch (err) { if (request===version) text('notice',err.message); }
  finally { if (request===version) $('calculate').disabled=false; }
};

function stop() {
  if (active?.watch != null) navigator.geolocation.clearWatch(active.watch);
  if (active?.frame) cancelAnimationFrame(active.frame);
  active = null;
  show('points',true);
  show('simulation',simulation);
  invalidate();
}

async function begin() {
  if (active || !plan) return;
  if (!user) { authenticate(begin,simulation); return; }
  const before = version;
  $('start').disabled = true;
  try {
    await api('/auth/session');
    if (!simulation) {
      const point = await getGPS();
      if (meters(point,places.origin) > 120) throw Error('Estás lejos del origen. Usa tu ubicación y calcula otra vez.');
    }
    if (version !== before || !user) return;
    const trip = {owner:user.id, id:crypto.randomUUID(), start:performance.now(),
      seconds:0, previous:performance.now(), paused:false, speed:Number($('speed').value)};
    active = trip;
    for (const id of ['points','simulation','start']) show(id,false);
    for (const id of ['live','progress']) show(id,true);
    show('pause',simulation);
    text('finish',simulation?'Detener':'Finalizar');
    text('pause','Pausar');
    text('notice',simulation?'El recorrido se guardará al llegar al destino.':'Sigue las normas de tránsito. No uses el teléfono al conducir.');
    $('progress').firstElementChild.value=0;
    text('tripStatus',simulation?'En marcha':'Buscando la señal GPS…');
    if (simulation) {
      const positionAt = playback(plan);
      const tick = now => {
        if (trip !== active) return;
        if (!trip.paused && !document.hidden) trip.seconds += Math.max(0,now-trip.previous)*trip.speed/1000;
        trip.previous = now;
        const {point, fraction, waiting} = positionAt(trip.seconds);
        pin('car',point,'car');
        signals.forEach((s,i)=>{
          const phase = trip.seconds % (s.rojo+s.verde+s.amarillo);
          const dot = pin('signal'+i,s,'signal');
          if (dot) dot.style.background = phase<s.rojo?'#ff5252':phase<s.rojo+s.verde?'#22dd9a':'#ffba44';
        });
        $('progress').firstElementChild.value = fraction;
        text('tripStatus',(trip.paused?'En pausa':waiting?'Semáforo en rojo':'En marcha')+' · '+distance(fraction*plan.distancia_m)+' · '+trip.speed+'×');
        if (trip.seconds >= plan.tiempo_estimado_s) complete();
        else trip.frame = requestAnimationFrame(tick);
      };
      trip.frame = requestAnimationFrame(tick);
    } else {
      trip.watch = navigator.geolocation.watchPosition(location=>{
        if (trip !== active || location.coords.accuracy > 50) return;
        const point = locationPoint(location);
        pin('gps',point,'gps');
        const remaining = meters(point,places.destination);
        $('progress').firstElementChild.value = Math.max(0,1-remaining/plan.distancia_m);
        text('tripStatus',distance(remaining)+' al destino en línea recta');
        if (remaining < 30) complete();
      },()=> { if (active===trip) text('tripStatus','Sin señal GPS. Comprueba los permisos.'); },
      {enableHighAccuracy:true,maximumAge:0,timeout:15000});
    }
  } catch (err) { text('notice',err.message); }
  finally { $('start').disabled=false; }
}
$('start').onclick = begin;
$('pause').onclick = () => {
  active.paused = !active.paused;
  text('pause',active.paused?'Reanudar':'Pausar');
};
$('finish').onclick = () => {
  if (simulation) {
    if (!active.paused) $('pause').click();
    question('Detener simulación','El recorrido incompleto no se guardará en tu historial.','Detener',stop);
  } else {
    question('Finalizar navegación','Confirma que completaste la ruta para guardarla en Realizadas.','Guardar recorrido',complete,stop);
  }
};

function complete() {
  if (!active || !plan || user?.id !== active.owner) return;
  $('confirm').close();
  const body = {client_id:active.id,kind:simulation?'simulated':'real',
    origin:places.origin,destination:places.destination,distance_m:plan.distancia_m,
    duration_s:simulation?plan.tiempo_estimado_s:Math.max(1,(performance.now()-active.start)/1000),
    completed_at:Math.floor(Date.now()/1000),source:'web'};
  pending.set(active.id,{owner:active.owner,body});
  stop();
  text('notice','Recorrido finalizado · '+distance(body.distance_m)+' · '+duration(body.duration_s));
  flushPending();
}

async function flushPending() {
  for (const [id,item] of pending) {
    if (!user || user.id!==item.owner || item.sending) continue;
    item.sending=true;
    try {
      await api('/history',item.body);
      pending.delete(id);
      toast('Recorrido guardado en '+(item.body.kind==='real'?'Realizadas.':'Simuladas.'));
      if (tab==='history') loadHistory();
    } catch {
      if (user?.id===item.owner) toast('Guardado pendiente. Mantén la pestaña abierta y vuelve al historial para reintentar.');
    } finally { item.sending=false; }
  }
}
window.addEventListener('online',flushPending);
$('refreshHistory').onclick = () => loadHistory();
all('[data-kind]').forEach(button=>button.onclick=()=>{
  historyKind=button.dataset.kind;
  all('[data-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  loadHistory();
});

function entry(item) {
  const el = document.createElement('article');
  el.className='entry';
  el.innerHTML='<div class="row"><time></time><button class="icon" aria-label="Eliminar recorrido"></button></div><h3></h3><small></small><button class="text">Usar estos puntos</button>';
  el.querySelector('time').textContent = new Date(item.completed_at*1000).toLocaleString('es-PE',{dateStyle:'medium',timeStyle:'short'});
  el.querySelector('h3').textContent = item.origin.name+' → '+item.destination.name;
  el.querySelector('small').textContent = [distance(item.distance_m),duration(item.duration_s),item.source==='web'?'Web':'Android'].join(' · ');
  const remove = el.querySelector('.icon');
  remove.append(icon('trash-2'));
  remove.onclick = () => question('Eliminar recorrido','También se eliminará del historial de tus otros dispositivos.','Eliminar',async()=>{
    try { await api('/history/'+item.id,{},'DELETE'); loadHistory(); }
    catch (err) { toast(err.message); }
  });
  el.querySelector('.text').onclick = async () => {
    if (item.kind==='simulated') await openSimulator(false);
    else enter('routes');
    if (tab!=='routes' || simulation!==(item.kind==='simulated')) return;
    setPlace('origin',item.origin);
    setPlace('destination',item.destination);
    focusPoint(item.destination);
  };
  return el;
}
async function loadHistory(before) {
  if (!user || tab!=='history') return;
  flushPending();
  const request = ++historyVersion;
  show('more',false);
  if (!before) text('entries','Consultando recorridos…');
  try {
    const data = await api('/history?kind='+historyKind+(before?'&before='+before:''));
    if (request!==historyVersion || tab!=='history') return;
    const list = $('entries');
    if (!before) list.replaceChildren();
    data.items.forEach(item=>list.append(entry(item)));
    if (!before && !data.items.length) {
      const simulated = historyKind==='simulated';
      list.innerHTML='<div class="empty"><h3></h3><p></p><button class="secondary"></button></div>';
      list.firstChild.prepend(icon(simulated?'play':'route'));
      list.querySelector('h3').textContent=simulated?'Aún no hay simulaciones':'Aún no hay rutas realizadas';
      list.querySelector('p').textContent='Aquí aparecerán los recorridos finalizados en la web y en Android.';
      const button=list.querySelector('button');
      button.textContent=simulated?'Abrir simulador':'Planificar una ruta';
      button.onclick=()=>simulated?openSimulator(false):enter('routes');
    }
    show('more',Boolean(data.next));
    text('more','Ver más');
    $('more').onclick=()=>loadHistory(data.next);
  } catch(err) {
    if(request!==historyVersion || tab!=='history') return;
    if (!before) text('entries',err.message);
    show('more',true);
    text('more','Reintentar');
    $('more').onclick=()=>loadHistory(before);
  }
}

async function verifySession() {
  try {
    const account = user ? await api('/auth/session') : (await api('/auth/status')).account;
    if (!user && account) updateUser(account);
    if (tab==='history') loadHistory();
  } catch (err) { if (user) toast(err.message); }
}
document.addEventListener('visibilitychange',()=>{
  if (active) active.previous=performance.now();
  if (!document.hidden) verifySession();
});
window.addEventListener('pageshow',event=>{if(event.persisted) verifySession();});
// Borra las vistas privadas incluso si la pestaña que cerró la sesión es otra.
sessions?.addEventListener('message', event => {
  if (event.data === 'logout') {
    if (user) clearSession();
  } else if (event.data === 'login') {
    if (user) clearSession();
    $('auth').close();
    verifySession();
  }
});
setInterval(()=>{
  if (user && user.expires*1000<=Date.now()) clearSession();
  else if (simulation && !document.hidden) verifySession();
},30000);
verifySession();
