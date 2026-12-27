import {useState,useEffect,useRef} from 'react'
import {FaMap, FaRoute, FaCarSide, FaClockRotateLeft, FaUser, FaXmark} from 'react-icons/fa6'
import { FcGoogle } from 'react-icons/fc'
import {api,auth} from './sesion'
import './Cuenta.css'

const apartados=[['mapa','Mapa',FaMap],['rutas','Navegación',FaRoute],['simulador','Simulador',FaCarSide],['historial','Historial',FaClockRotateLeft],['perfil','Perfil',FaUser]]
function aplicar() {
  const modo=localStorage.getItem('vmTema')||'auto'
  const hora=Number(new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',hour:'2-digit',hourCycle:'h23'}).format(new Date()))
  document.documentElement.dataset.mapa=modo==='noche'||(modo==='auto'&&(hora>=19||hora<6))?'noche':'dia'
}
function Actividad({usuario}) {
  const [kind,tipo]=useState('real')
  const [lista,setLista]=useState([])
  const [cursor,paginar]=useState(null)
  const [error,mensaje]=useState('')
  const [cargando,esperar]=useState(true)
  const actual=useRef()
  async function cargar(next) {
    actual.current?.abort()
    const abort=new AbortController()
    actual.current=abort
    esperar(true)
    mensaje('')
    if(!next){setLista([]);paginar(null)}
    try {
      const r=await api('/history?kind='+kind+(next?'&before='+next:''),null,abort.signal)
      if(abort.signal.aborted)return
      setLista(prev=>next?[...prev,...r.items]:r.items)
      paginar(r.next)
    }catch(e){if(!abort.signal.aborted)mensaje(e.message)}
    finally{if(!abort.signal.aborted)esperar(false)}
  }
  useEffect(()=>{cargar();return ()=>actual.current?.abort()},[kind,usuario.id])
  async function borrar(id) {
    if(!confirm('¿Eliminar este recorrido del historial de tu cuenta en todos tus dispositivos?'))return
    try {await api('/history/'+id,{},null,'DELETE');setLista(prev=>prev.filter(t=>t.id!==id))}
    catch(e){mensaje(e.message)}
  }
  const km=lista.reduce((n,t)=>n+t.distance_m,0)/1000
  const seg=lista.reduce((n,t)=>n+t.duration_s,0)
  return <>
    <div className="vm-dos"><button aria-pressed={kind==='real'} onClick={()=>tipo('real')}>Realizadas</button>
    <button aria-pressed={kind==='simulated'} onClick={()=>tipo('simulated')}>Simuladas</button></div>
    {lista.length>0 && <p>{lista.length} viajes visibles · {km.toFixed(2)} km · {Math.round(seg/60)} min</p>}
    {lista.map(t=><article key={t.id}>
      <small>{new Date(t.completed_at*1000).toLocaleString('es-PE',{timeZone:'America/Lima'})} · {t.source==='android'?'Android':'Web'}</small>
      <strong>{t.origin.name} → {t.destination.name}</strong>
      <span>{(t.distance_m/1000).toFixed(2)} km · {Math.floor(t.duration_s/60)} min {Math.floor(t.duration_s%60)} s</span>
      <div className="vm-dos"><button onClick={()=>{
        sessionStorage.setItem('vmViaje',JSON.stringify({id:usuario.id,origin:t.origin,destination:t.destination}))
        location.hash=t.kind==='real'?'rutas':'simulador'
      }}>Usar estos puntos</button><button onClick={()=>borrar(t.id)}>Eliminar</button></div>
    </article>)}
    {cargando?<p>Cargando viajes…</p>:error?<p role="alert">{error}</p>:!lista.length&&<p>Aún no hay viajes en esta sección.</p>}
    {cursor&&<button disabled={cargando} onClick={()=>cargar(cursor)}>Ver más</button>}
    <button disabled={cargando} onClick={()=>cargar()}>Actualizar historial</button>
  </>
}
export default function Cuenta({vista,sesion,acceso}) {
  const dialog=useRef()
  const [tema,cambiar]=useState(localStorage.getItem('vmTema')||'auto')
  const [aviso,avisar]=useState('')
  const [codigo,setCodigo]=useState('')
  const [datos,stats]=useState(null)
  const [busy,setBusy]=useState(false)
  const user=sesion?.user
  const android=vista==='android'
  const visible=['historial','perfil','android'].includes(vista)
  useEffect(()=>{aplicar();const timer=setInterval(aplicar,30000);return ()=>clearInterval(timer)},[tema])
  useEffect(()=>{
    if(visible) dialog.current.showModal()
    else dialog.current.close()
    avisar('');setCodigo('');stats(null)
    let activo=true
    if(visible&&user?.role==='admin')api('/auth/admin/summary').then(r=>{if(activo)stats(r)}).catch(()=>{})
    return ()=>{activo=false}
  },[vista,user?.id,user?.role])
  useEffect(()=>{if(!codigo)return;const t=setTimeout(()=>setCodigo(''),120000);return ()=>clearTimeout(t)},[codigo])
  async function ejecutar(fn){
    if(busy)return
    avisar('');setBusy(true)
    try{await fn()}catch(e){avisar(e.message)}finally{setBusy(false)}
  }
  function salir(scope){ejecutar(async()=>{await auth.signOut({scope});location.hash='inicio'})}
  return <>
    {vista!=='inicio' && <nav className="vm-tabs" aria-label="Secciones de VesMove">
      {apartados.map(([id,label,Icon])=><a href={'#'+id} key={id} aria-current={id===vista?'page':undefined}><Icon aria-hidden="true"/>{label}</a>)}
    </nav>}
    <dialog className="vm-perfil" aria-label={android?'Vincular Android':vista==='historial'?'Historial':'Mi perfil'} ref={dialog} onCancel={()=>{location.hash='mapa'}}>
      <header><h2>{android?'Vincular Android':vista==='historial'?'Historial de rutas':'Mi perfil'}</h2>
        <button aria-label="Volver al mapa" onClick={()=>{location.hash='mapa'}}><FaXmark/></button></header>
      {vista==='perfil'&&<label>Tema del mapa<select value={tema} onChange={e=>{localStorage.setItem('vmTema',e.target.value);cambiar(e.target.value)}}>
        <option value="auto">Automático · hora de Lima</option><option value="dia">Claro</option><option value="noche">Oscuro</option></select></label>}
      {user?<><p>{user.email} · {user.role==='admin'?'Administrador':'Usuario'}</p>
        {vista==='historial'?<Actividad key={user.id} usuario={user}/>:android?<>
          <p>Genera un código solo si iniciaste este acceso en tu propio teléfono. No lo compartas.</p>
          {codigo?<><strong className="vm-codigo">{codigo}</strong><p>En la app toca «Ingresar código del navegador». El código vence en dos minutos y sirve una sola vez.</p></>:
            <button disabled={busy} onClick={()=>ejecutar(async()=>setCodigo((await api('/auth/mobile-code',{})).code))}>Generar código para Android</button>}
          <button disabled={busy} onClick={()=>salir('local')}>Cerrar sesión en el navegador</button>
        </>:<>
          {datos&&<p>Administración · {datos.accounts} cuentas y {datos.trips} recorridos</p>}
          <button onClick={()=>{location.hash='historial'}}>Ver mis recorridos</button>
          <button disabled={busy} onClick={()=>salir('local')}>Cerrar sesión</button>
          <button disabled={busy} onClick={()=>{if(confirm('¿Cerrar todas las sesiones de VesMove?'))salir('global')}}>Cerrar sesión en todos los dispositivos</button>
        </>}
      </>:<>
        <p>{android?'Usa la misma cuenta que en VesMove Web.':'Como invitado puedes explorar el mapa. Inicia sesión para guardar viajes y acceder al simulador.'}</p>
        {android&&<button disabled={busy} onClick={()=>ejecutar(async()=>{const {error}=await auth.signInWithOAuth({provider:'google'});if(error)throw error})}><FcGoogle/> Continuar con Google</button>}
        <button onClick={acceso}>Iniciar sesión</button>
      </>}
      {aviso&&<p role="alert">{aviso}</p>}
    </dialog>
  </>
}
