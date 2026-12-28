import { useEffect, useRef, useState } from 'react'
import { FaArrowLeft, FaArrowRightFromBracket, FaCircleCheck, FaUser, FaXmark } from 'react-icons/fa6'
import { FcGoogle } from 'react-icons/fc'
import GloboMundo from './GloboMundo.jsx'
import { auth, procesarRetorno } from './sesion'
import './AccesoVesMove.css'
// Activa cada botón después de configurar su proveedor en Supabase.
const proveedores = [
  ['google', 'Google'],

  // ['apple', 'Apple'],

  // ['github', 'GitHub'],
]

const coloresLampara = ['turquesa', 'ámbar', 'violeta', 'rosa', 'apagada']

const titulos = {
  ingresar: 'Iniciar sesión',
  admin: 'Acceso de administración',
  registro: 'Crear cuenta',
  recuperar: 'Recuperar contraseña',
  telefono: 'Verificar celular',
  codigo: 'Ingresa el código SMS',
  nueva: 'Elige una contraseña nueva',
}

function enlaceAcceso(recuperacion = false) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  if (recuperacion) url.searchParams.set('recuperar', '1')
  return url.href
}

function comprobar({ data, error }) {
  if (error) throw error
  return data
}

function LamparaAcceso({ color, cambiarColor }) {
  const inicio = useRef(null)

  function iniciarTiron(evento) {
    if (!evento.isPrimary || evento.button !== 0) return
    inicio.current = evento.clientY
    evento.currentTarget.setPointerCapture(evento.pointerId)
  }

  function moverTiron(evento) {
    if (inicio.current === null || !evento.isPrimary) return
    const distancia = Math.min(18, Math.max(0, evento.clientY - inicio.current))
    evento.currentTarget.style.setProperty('--vm-tiron', `${distancia}px`)
  }

  function soltarTiron(evento) {
    inicio.current = null
    evento.currentTarget.style.removeProperty('--vm-tiron')
  }

  return (
    <div className="vm-acceso-lampara">
      <span className="vm-lampara-pantalla" aria-hidden="true" />
      <button className="vm-lampara-aro" type="button"
        aria-label={`Cambiar luz de la lámpara. Luz actual: ${color}`}
        title="Tira del aro o púlsalo para cambiar la luz"
        onPointerDown={iniciarTiron}
        onPointerMove={moverTiron}
        onLostPointerCapture={soltarTiron}
        onClick={cambiarColor}
      />
    </div>
  )
}

export default function AccesoVesMove({ volverAlMapa }) {
  const [modo, setModo] = useState('')
  const [luz, setLuz] = useState(0)
  const [usuario, setUsuario] = useState(null)
  const [aviso, setAviso] = useState('')
  const [pendiente, setPendiente] = useState('')
  const [espera, setEspera] = useState(0)
  const [ocupado, setOcupado] = useState(false)
  const [mostrarClaveEnPantalla, setMostrarClaveEnPantalla] = useState(false)


  const esAdmin = usuario?.app_metadata?.role === 'admin'

  useEffect(() => {
    if (!espera) return
    const timer = window.setTimeout(() => setEspera(n => Math.max(0, n - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [espera])

  function confirmarCorreo(correo, datos) {
    setPendiente(correo)
    setEspera(datos.retry_after ?? 60)
    setAviso(datos.detail || 'Busca el mensaje de confirmación en tu bandeja de entrada o en spam.')
    setModo('pendiente')
  }

  async function reenviar(correo) {
    if (ocupado) return
    setOcupado(true)
    try {
      confirmarCorreo(correo, comprobar(await auth.resend({email: correo})))
    } catch (error) {
      setAviso(error.message || 'No se pudo reenviar el correo.')
    } finally {
      setOcupado(false)
    }
  }

  useEffect(()=>{
    let alive=true
    const activar=msg=>{
      if(!alive || !msg) return
      setModo(msg==='nueva'?'nueva':'ingresar')
      if(msg!=='nueva')setAviso(msg)
      const dialog=document.getElementById('pantalla-acceso')
      if(dialog&&!dialog.open)dialog.showModal()
    }
    procesarRetorno().then(activar).catch(e=>activar(e.message))
    return ()=>{alive=false}
  },[])
  // Restaura la sesión y abre el formulario tras verificar el correo.
  useEffect(() => {
    
    const { data: { subscription } } = auth.onAuthStateChange((evento, sesion) => {
      const cuenta = sesion?.user ?? null
      setUsuario(cuenta)
      if (evento === 'PASSWORD_RECOVERY') {
        setModo('nueva')
      } else if (cuenta && ['SIGNED_IN', 'INITIAL_SESSION'].includes(evento)) {
        setPendiente('')
        setEspera(0)
        setModo(actual => actual === 'nueva' ? actual : 'sesion')
      }
    })
    return () => subscription.unsubscribe()
  }, [])

  // Abre la pantalla de acceso al continuar una verificación o recuperación.
  useEffect(() => {
    if (modo !== 'telefono' && modo !== 'nueva') return
    const pantalla = document.getElementById('pantalla-acceso')
    if (pantalla && !pantalla.open) pantalla.showModal()
  }, [modo])

  // Vuelve al mapa cuando se completa el acceso en la pantalla.
  useEffect(() => {
    if (modo !== 'sesion' || !usuario) return
    const pantalla = document.getElementById('pantalla-acceso')
    if (!pantalla?.open) return
    pantalla.close()
    if (!['#mapa','#rutas','#trafico','#simulador','#android','#perfil','#historial'].includes(window.location.hash)) window.location.hash = 'mapa'
  }, [modo, usuario])

  // Abre el formulario elegido desde los botones de la portada.
  useEffect(() => {
    const pantalla = document.getElementById('pantalla-acceso')
    if (!pantalla) return

    function seleccionarFormulario(evento) {
      if (evento.detail === 'salida') {
        setModo('salida')
        setAviso('')
        return
      }
      if (modo === 'nueva') return
      if (evento.detail === 'recuperar') {setModo('recuperar'); return}
      if(usuario) return
      if (evento.detail !== 'ingresar' && evento.detail !== 'registro') return
      setModo(evento.detail)
      setAviso('')
  
      setMostrarClaveEnPantalla(false)
    }

    if(window.location.hash==='#recuperar' && !pantalla.open) {
      setModo('recuperar')
      pantalla.showModal()
    }
    pantalla.addEventListener('vesmove:abrir-acceso', seleccionarFormulario)
    return () => pantalla.removeEventListener('vesmove:abrir-acceso', seleccionarFormulario)
  }, [usuario, modo])

  function abrir(nuevoModo) {
    setModo(nuevoModo)
    setAviso('')

    setMostrarClaveEnPantalla(false)
  }

  async function enviar(evento) {
    evento.preventDefault()
    if (ocupado) return
    const campos = new FormData(evento.currentTarget)
    const leer = nombre => String(campos.get(nombre) ?? '')
    const correo = leer('correo').trim()
    const clave = leer('clave')

    setOcupado(true)
    setAviso('')
    try {
      if (['registro', 'nueva'].includes(modo) && clave !== leer('confirmacion')) {
        throw new Error('Las contraseñas deben coincidir.')
      }
      switch (modo) {
        case 'registro': {
          const datos = comprobar(await auth.signUp({
            email: correo,
            password: clave,
          }))
          if (datos.session) abrir('sesion')
          else confirmarCorreo(correo, datos)
          break
        }
        case 'ingresar':
        case 'admin': {
          const datos = comprobar(await auth.signInWithPassword({
            email: correo,
            password: clave,
          }))
          if (datos.pending) {
            confirmarCorreo(correo, datos)
            break
          }
          const administrador = datos.user.app_metadata?.role === 'admin'
          if (modo === 'admin' && !administrador) {
            comprobar(await auth.signOut({ scope: 'local' }))
            throw new Error('Usa el acceso que corresponde a tu tipo de cuenta.')
          }
          abrir('sesion')
          break
        }
        case 'recuperar':
          comprobar(await auth.resetPasswordForEmail(correo))
          setAviso('Abre el enlace del correo en este mismo navegador para elegir tu contraseña.')
          break
        case 'nueva': {
          comprobar(await auth.updateUser({ password: clave }))
          const url = new URL(window.location.href)
          url.searchParams.delete('recuperar')
          window.history.replaceState(window.history.state, '', url)
          abrir('sesion')
          setAviso('Tu contraseña se actualizó.')
          break
        }
      }
    } catch (error) {
      setAviso(error.message || 'No se pudo completar la solicitud.')
    } finally {
      setOcupado(false)
    }
  }

  // Inicia el acceso social para el formulario de usuario.

  async function entrarConProveedor(provider) {
    if (ocupado) return

    setOcupado(true)
    setAviso('')
    try {
      comprobar(await auth.signInWithOAuth({
        provider,
        options: { redirectTo: enlaceAcceso() },
      }))
    } catch (error) {
      setAviso(error.message || 'No se pudo iniciar sesión con este proveedor.')
    } finally {
      setOcupado(false)
    }
  }

  async function salir() {
    if (ocupado) return
    setOcupado(true)
    setAviso('')
    try {
      comprobar(await auth.signOut({ scope: 'local' }))
      abrir('salida')
    } catch {
      setAviso('No se pudo cerrar la sesión. Vuelve a intentarlo.')
    } finally {
      setOcupado(false)
    }
  }

  const mostrandoSesion = usuario && ['', 'sesion'].includes(modo)
  const salidaConfirmada = modo === 'salida' && !usuario
  const vistaCuenta = mostrandoSesion || salidaConfirmada
  const mostrarRegreso = mostrandoSesion
  const mostrarLampara = !usuario && ['ingresar', 'registro'].includes(modo)

  const mostrarCorreo = ['registro', 'ingresar', 'admin'].includes(modo) ||
    modo === 'recuperar'

  const mostrarClave = ['registro', 'ingresar', 'admin', 'nueva'].includes(modo)
  const confirmarClave = ['registro', 'nueva'].includes(modo)

  return (
   <section
  id="acceso"
  className="vm-acceso vm-acceso-cuenta"
  data-vista-cuenta={Boolean(vistaCuenta)}
  data-luz={mostrarLampara || salidaConfirmada ? coloresLampara[luz] : undefined}
  aria-labelledby="vm-acceso-titulo"
  data-acceso-activo={Boolean(usuario) || modo === 'nueva'}
   >
      {mostrarRegreso ? (
        <button className="vm-acceso-volver" type="button" onClick={volverAlMapa}>
          <FaArrowLeft aria-hidden="true" /> Volver al mapa
        </button>
      ) : (
        <button className="vm-acceso-volver vm-acceso-cerrar" type="button"
          onClick={volverAlMapa} aria-label="Cerrar pantalla de acceso">
          <FaXmark aria-hidden="true" />
        </button>
      )}
      <div className="vm-cuenta-globo"><GloboMundo decorativo enlaceMapa /></div>
      <div className="vm-acceso-tarjeta">
        {vistaCuenta && <span className="vm-cuenta-icono" aria-hidden="true">
          {salidaConfirmada ? <FaCircleCheck /> : <FaUser />}
        </span>}
        <div className="vm-acceso-encabezado">
          <h2 id="vm-acceso-titulo">{salidaConfirmada ? 'Sesión cerrada' : mostrandoSesion ? 'Tu cuenta' : 'Acceso a VesMove'}</h2>
          {mostrarLampara && (
            <LamparaAcceso
              color={coloresLampara[luz]}
              cambiarColor={() => setLuz(actual => (actual + 1) % coloresLampara.length)}
            />
          )}
        </div>

        {mostrandoSesion ? (
          <div className="vm-acceso-form">
            <div className="vm-cuenta-datos">
              <span>{esAdmin ? 'Cuenta de administración' : 'Cuenta de usuario'}</span>
              <strong>{usuario.email}</strong>
            </div>
            <button className="vm-cuenta-salir" type="button" onClick={salir} disabled={ocupado}>
              <FaArrowRightFromBracket aria-hidden="true" /> {ocupado ? 'Cerrando sesión…' : 'Cerrar sesión'}
            </button>
          </div>
        ) : salidaConfirmada ? (
          <div className="vm-acceso-form">
            <p role="status">Cerraste sesión en VesMove.</p>
            <button className="vm-acceso-reingreso" type="button" onClick={() => abrir('ingresar')}>Volver a iniciar sesión</button>
          </div>
        ) : modo === 'pendiente' ? (
          <div className="vm-acceso-form vm-verificar">
            <h3>Revisa tu correo</h3>
            <strong>{pendiente}</strong>
            <p>Abre el enlace de confirmación y vuelve a iniciar sesión. Si no ves el mensaje, revisa la carpeta de spam.</p>
            <button type="button" className="vm-acceso-reingreso" onClick={() => abrir('ingresar')} disabled={ocupado}>
              Volver a iniciar sesión
            </button>
            <button type="button" className="vm-acceso-enlace" disabled={ocupado || espera>0}
              onClick={() => reenviar(pendiente)}>
              {espera ? `Reenviar en ${espera} s` : ocupado ? 'Solicitando…' : 'Reenviar correo de confirmación'}
            </button>
            <button type="button" className="vm-acceso-enlace" disabled={ocupado}
              onClick={() => { setPendiente(''); abrir('registro') }}>Corregir correo</button>
          </div>
        ) : (
          <>
            <div className="vm-acceso-opciones">
              <button type="button" aria-expanded={modo === 'ingresar'} onClick={() => abrir('ingresar')} disabled={ocupado}>Iniciar sesión</button>
              <button type="button" aria-expanded={modo === 'registro'} onClick={() => abrir('registro')} disabled={ocupado}>Crear cuenta</button>
            </div>
            {titulos[modo] && (
              <form key={modo} className="vm-acceso-form" onSubmit={enviar}>
                <h3>{titulos[modo]}</h3>
                {mostrarCorreo && (
                  <label>Correo electrónico
                    <input name="correo" type="email" autoComplete="email" defaultValue={pendiente} required />
                  </label>
                )}

                {mostrarClave && (
                  <div>
                    <label htmlFor="vesmove-clave">Contraseña</label>
                    <div className="vm-campo-clave">
                      <input
                        id="vesmove-clave"
                        name="clave"
                        type={mostrarClaveEnPantalla ? 'text' : 'password'}
                        autoComplete={confirmarClave ? 'new-password' : 'current-password'}
                        minLength={confirmarClave ? 8 : undefined}
                        required
                      />
                      <button
                        className="vm-ojo-clave"
                        type="button"
                        aria-label={mostrarClaveEnPantalla ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        onClick={() => setMostrarClaveEnPantalla(visible => !visible)}
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                          stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
                          <circle cx="12" cy="12" r="2.5" />
                          {!mostrarClaveEnPantalla && <path d="m3 3 18 18" />}
                        </svg>
                      </button>
                    </div>
                  </div>
                )}
                {confirmarClave && (
                  <label>Confirma la contraseña
                    <input name="confirmacion" type="password" autoComplete="new-password" minLength={8} required />
                  </label>
                )}

                <button type="submit" disabled={ocupado}>{ocupado ? 'Procesando…' : 'Continuar'}</button>
               {['ingresar', 'registro'].includes(modo) && (
                  <button
                    className="vm-acceso-enlace"
                    type="button"
                    disabled={ocupado}
                    onClick={async (evento) => {
                      const campo = evento.currentTarget.form?.elements.namedItem('correo')
                      if (!(campo instanceof HTMLInputElement) || !campo.reportValidity()) return

                      await reenviar(campo.value.trim())
                    }}
                  >
                    Reenviar correo de confirmación
                  </button>
                )}

                {/* Acceso social disponible en el registro y el ingreso de usuarios. */}
                {['ingresar', 'registro'].includes(modo) && (
                  <div className="vm-acceso-social">
                    <span>O continúa con</span>
                    {proveedores.map(([proveedor, nombre]) => (
                      <button
                        key={proveedor}
                        className="vm-acceso-proveedor"
                        type="button"
                        disabled={ocupado}
                        onClick={() => entrarConProveedor(proveedor)}
                      >
                        {proveedor === 'google' && <FcGoogle aria-hidden="true" />}
                        Continuar con {nombre}
                      </button>
                    ))}
                  </div>
                )}
                {['ingresar', 'admin'].includes(modo) && (
                  <button className="vm-acceso-enlace" type="button" disabled={ocupado} onClick={() => abrir('recuperar')}>
                    ¿Olvidaste tu contraseña?
                  </button>
                )}

              </form>
            )}
          </>
        )}
        {aviso && <p role="status" className="vm-acceso-aviso">{aviso}</p>}
      </div>
    </section>
  )
}
