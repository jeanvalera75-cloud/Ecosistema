// La única sesión de la web es la cookie HttpOnly emitida por FastAPI.
let cuenta
const listeners = new Set()
let revision = 0
const canal = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('vesmove-session') : null
function emitir(user, tipo, difundir = true) {
  if (tipo === 'SIGNED_OUT' || (cuenta && cuenta.user.id!==user?.id)) sessionStorage.removeItem('vmViaje')
  revision++
  cuenta = user ? { user: { ...user, app_metadata: { role: user.role } } } : null
  for (const f of listeners) f(tipo, cuenta)
  if (difundir) canal?.postMessage('refresh')
}
export async function api(path, body, signal, method = body ? 'POST' : 'GET') {
  const headers = { 'Content-Type': 'application/json' }
  if (cuenta && !path.startsWith('/auth/login') && path !== '/auth/status')
    headers['X-VesMove-Account'] = cuenta.user.id
  const res = await fetch(path, { method, signal, credentials:'same-origin', headers,
    body: body ? JSON.stringify(body) : undefined })
  const data = await res.json().catch(()=>null)
  if (path==='/auth/login' && res.status===403 && data?.pending===true) return data
  if (!res.ok || !data) {
    if (res.status===401 && cuenta && !['/auth/login','/auth/confirm','/auth/exchange'].includes(path)) emitir(null,'SIGNED_OUT',false)
    throw new Error(data?.detail || 'No se pudo conectar con VesMove. Intenta de nuevo.')
  }
  return data
}
async function restaurar() {
  const version=revision
  try {
    const data=await api('/auth/status')
    if (version===revision) emitir(data.account,data.account?'INITIAL_SESSION':'SIGNED_OUT',false)
  } catch { if (cuenta===undefined) emitir(null,'INITIAL_SESSION',false) }
}
if (canal) canal.onmessage=restaurar
restaurar()

let externo
async function proveedor() {
  if (externo) return externo
  const { provider } = await api('/auth/providers')
  if (!provider) throw new Error('El acceso externo aún no está configurado en este servidor.')
  const { createClient } = await import('@supabase/supabase-js')
  // Solo el verificador PKCE se comparte con la pestaña que vuelve del correo.
  const memoria = new Map()
  const storage = {
    getItem: k => k.endsWith('-code-verifier') ? localStorage.getItem(k) : memoria.get(k) ?? null,
    setItem: (k,v) => k.endsWith('-code-verifier') ? localStorage.setItem(k,v) : memoria.set(k,v),
    removeItem: k => k.endsWith('-code-verifier') ? localStorage.removeItem(k) : memoria.delete(k)
  }
  externo=createClient(provider.url,provider.key,{auth:{flowType:'pkce',storage,
    storageKey:'vm-auth-2',autoRefreshToken:false,detectSessionInUrl:false}})
  return externo
}
async function intercambiar(session, reset=false, google=false) {
  if (!session) throw new Error('Abre un enlace de acceso válido en este navegador.')
  try {
    const user=await api('/auth/exchange',{token:session.access_token,reset,google})
    emitir(user,'SIGNED_IN')
  } finally {
    await externo.auth.signOut({scope:'local'}).catch(()=>{})
  }
}
let retorno
export function procesarRetorno() {
  return retorno ??= (async()=>{
    const url=new URL(location.href)
    const code=url.searchParams.get('code')
    const hash=new URLSearchParams(url.hash.slice(1))
    const failed=hash.has('error')||url.searchParams.has('error')
    if (!code && !hash.has('access_token') && !failed) return
    history.replaceState(null,'','/#inicio')
    if (failed) return 'El enlace venció o el acceso se canceló. Inténtalo de nuevo.'
    if (!code) {
      if(['signup','email'].includes(hash.get('type'))) {
        try {
          const result=await api('/auth/confirm',{token:hash.get('access_token')})
          if (result.confirmed) return 'Correo confirmado. Ya puedes iniciar sesión en la web o en Android.'
        } catch { /* El enlace no basta para dar por confirmada una dirección. */ }
      }
      return 'Inicia sesión para comprobar tu cuenta. Si el enlace venció, pide otro.'
    }
    const modo=localStorage.getItem('vm-retorno')
    localStorage.removeItem('vm-retorno')
    const client=await proveedor()
    const {data,error}=await client.auth.exchangeCodeForSession(code)
    if (error) throw new Error('Abre el enlace en el navegador donde lo solicitaste o pide otro.')
    if (modo==='recuperar') return 'nueva'
    await intercambiar(data.session,false,modo==='android'||modo==='mapa')
    location.hash=modo==='android'?'android':'mapa'
  })()
}
export const auth = {
  onAuthStateChange(f) {
    listeners.add(f)
    if (cuenta!==undefined) f('INITIAL_SESSION',cuenta)
    return {data:{subscription:{unsubscribe:()=>listeners.delete(f)}}}
  },
  async signInWithPassword(body) {
    const user=await api('/auth/login',body)
    if (user.pending) return {data:user}
    emitir(user,'SIGNED_IN')
    return {data:cuenta}
  },
  async signUp(body) {
    const user=await api('/auth/register',body)
    if(!user.pending) emitir(user,'SIGNED_IN')
    return {data:user.pending ? user : {session:cuenta}}
  },
  async resend({email}) {return {data:await api('/auth/resend',{email})}},
  async signOut({scope}) {
    await api(scope==='global'?'/auth/logout-all':'/auth/logout',{})
    emitir(null,'SIGNED_OUT')
    return {data:null}
  },
  async signInWithOAuth({provider}) {
    localStorage.setItem('vm-retorno',location.hash==='#android'?'android':'mapa')
    return (await proveedor()).auth.signInWithOAuth({provider,options:{
      redirectTo:location.origin+'/',scopes:'openid email profile',queryParams:{prompt:'select_account'}
    }})
  },
  async resetPasswordForEmail(email) {
    localStorage.setItem('vm-retorno','recuperar')
    // El acceso por enlace también admite cuentas anteriores de VesMove sin usuario de Auth.
    return (await proveedor()).auth.signInWithOtp({email, options:{emailRedirectTo:location.origin+'/'}})
  },
  async updateUser({password}) {
    const c=await proveedor()
    const {error}=await c.auth.updateUser({password})
    if (error) throw new Error('No se pudo guardar la contraseña. Pide un enlace nuevo o revisa los requisitos.')
    await intercambiar((await c.auth.getSession()).data.session,true)
    return {data:cuenta}
  }
}
export function guardarViaje(kind, origen, destino, metros, segundos) {
  if (!cuenta) return Promise.reject(new Error('Inicia sesión para guardar el viaje.'))
  const place=({nombre,punto})=>({name:nombre.slice(0,200),lon:punto[0],lat:punto[1]})
  const payload={kind,origin:place(origen),destination:place(destino),source:'web',distance_m:metros,
    duration_s:Math.max(segundos,1),client_id:crypto.randomUUID(),completed_at:Math.floor(Date.now()/1000)}
  const id=cuenta.user.id
  return api('/history',payload).catch(err=>{
    if (cuenta?.user.id===id && err instanceof TypeError) return api('/history',payload)
    throw err
  })
}
