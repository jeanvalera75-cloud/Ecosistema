import { useEffect, useRef, useState } from 'react'
import { FaLocationCrosshairs } from 'react-icons/fa6'

const villaElSalvador = [{ lat: -12.213, lng: -76.937 }];
const arcos = [
  [41.88, -87.63, -12.213, -76.937, 0.32],
  [34.05, -118.24, -12.213, -76.937, 0.24],
  [-12.213, -76.937, -23.55, -46.63, 0.18],
  [-12.213, -76.937, -33.45, -70.67, 0.11],
  [48.86, 2.35, -23.55, -46.63, 0.37],
  [35.68, 139.69, -33.45, -70.67, 0.41],
].map(([latInicio, lngInicio, latFin, lngFin, altura]) => ({
  latInicio, lngInicio, latFin, lngFin, altura,
}));

const vistaInicial = { lat: 4, lng: -94, altitude: 1.85 }
const nodos = [...new Map(arcos.flatMap(arco => [
  [`${arco.latInicio},${arco.lngInicio}`, { lat: arco.latInicio, lng: arco.lngInicio }],
  [`${arco.latFin},${arco.lngFin}`, { lat: arco.latFin, lng: arco.lngFin }],
])).values()].filter(({ lat, lng }) => lat !== villaElSalvador[0].lat || lng !== villaElSalvador[0].lng)

function iluminarSuperficie(material) {
  material.specular?.set('#092746')
  material.shininess = 10
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float borde = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
      float direccion = clamp(0.64 + normal.y * 0.28 - normal.x * 0.22, 0.35, 1.0);
      outgoingLight += diffuseColor.rgb * 0.45;
      outgoingLight += vec3(0.025, 0.13, 0.38) * pow(borde, 4.0) * direccion;
      outgoingLight += vec3(0.08, 0.63, 1.0) * pow(borde, 16.0) * direccion;
      #include <opaque_fragment>
    `)
  }
}

export default function GloboMundo({ decorativo = false, enlaceMapa = false }) {
  const contenedor = useRef(null)
  const globoActual = useRef(null)
  const [aviso, setAviso] = useState('')

  useEffect(() => {
    const elemento = contenedor.current
    let globo
    let observador

    let desmontado = false
    let iniciado = false
    let visible = false
    async function iniciar() {
      try {
        const { default: Globe } = await import('globe.gl')
        if (desmontado) return
        // Usa la imagen de la Tierra y empieza mirando hacia Sudamérica.
        globo = new Globe(elemento, { animateIn: false })
          .globeImageUrl(`${import.meta.env.BASE_URL}earth-night.jpg`)
          .backgroundColor('rgba(0,0,0,0)')
          .atmosphereColor('#64dfff')
          .atmosphereAltitude(0.22)
          .arcsData(arcos)
          .arcStartLat('latInicio')
          .arcStartLng('lngInicio')
          .arcEndLat('latFin')
          .arcEndLng('lngFin')
          .arcAltitude('altura')
          .arcStroke(0.22)
          .arcColor(() => ['rgba(51,170,255,0.25)', 'rgba(104,246,255,0.9)', 'rgba(51,170,255,0.25)'])
          .arcsTransitionDuration(0)
          .pointsData(nodos)
          .pointAltitude(0.009)
          .pointRadius(0.3)
          .pointColor(() => '#72f7ff')
          .pointsTransitionDuration(0)
          .pointOfView(vistaInicial)

        iluminarSuperficie(globo.globeMaterial())
        globoActual.current = globo

        // Activa un giro lento y respeta la preferencia de movimiento reducido.
        const controles = globo.controls()
        controles.enablePan = false
        controles.enableRotate = !decorativo || enlaceMapa
        controles.enableZoom = false
        controles.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
        controles.autoRotateSpeed = decorativo ? 0.85 : 0.25
        for (const luz of globo.lights()) luz.intensity *= 1.4

        if (enlaceMapa) {
          globo.htmlElementsData(villaElSalvador)
            .htmlAltitude(0.012)
            .htmlElement(() => {
              const punto = document.createElement('span')
              punto.className = 'vesmove-globo-punto'
              const enlace = document.createElement('a')
              enlace.className = 'vesmove-globo-destino'
              enlace.href = '#mapa'
              enlace.textContent = 'Villa El Salvador'
              enlace.addEventListener('click', () => enlace.closest('dialog')?.close())
              punto.append(enlace)
              return punto
            })
            .htmlElementVisibilityModifier((punto, visible) => {
              punto.hidden = !visible
            })
        }

        // Ajusta el tamaño cuando cambia el espacio disponible en la portada.
        function ajustarTamano() {
          globo.width(elemento.clientWidth).height(elemento.clientHeight)
        }

        ajustarTamano()
        observador = new ResizeObserver(ajustarTamano)
        observador.observe(elemento)
        if (!visible) globo.pauseAnimation()
      } catch {
        if (!desmontado) setAviso('No se pudo iniciar el globo 3D en este navegador.')
      }
    }
    // Un diálogo cerrado no necesita un contexto WebGL.
    const visibilidad = new IntersectionObserver(([entrada]) => {
      if (desmontado) return
      visible = entrada.isIntersecting
      if (!visible) {
        globo?.pauseAnimation()
      } else if (!iniciado) {
        iniciado = true
        iniciar()
      } else {
        globo?.resumeAnimation()
      }
    })
    visibilidad.observe(elemento)

    // Libera los recursos cuando se desmonta la portada.
    return () => {
      desmontado = true
      visibilidad.disconnect()
      observador?.disconnect()
      globoActual.current = null
      globo?.pauseAnimation()
      globo?._destructor?.()
      elemento.replaceChildren()
    }
  }, [decorativo, enlaceMapa])

  return (
    <div className={`vesmove-globo${aviso ? " vesmove-globo-sin-webgl" : ""}`} aria-hidden={decorativo && !enlaceMapa || undefined}>
      <div
        ref={contenedor}
        className="vesmove-globo-mapa"
        aria-label="Globo terráqueo interactivo"
      />
      {aviso && enlaceMapa && <a className="vesmove-globo-reserva" href="#mapa"
        onClick={evento => evento.currentTarget.closest('dialog')?.close()}>Villa El Salvador</a>}
      {!aviso && !decorativo && <div className="vesmove-globo-controles">
        <span>Arrastra para girar</span>
        <button type="button" aria-label="Centrar el globo en Villa El Salvador"
          title="Centrar el globo en Villa El Salvador"
          onClick={() => globoActual.current?.pointOfView(vistaInicial,
            window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 650)}>
          <FaLocationCrosshairs aria-hidden="true" />
        </button>
      </div>}
      {aviso && !decorativo && <p className="vesmove-globo-aviso" role="status">{aviso}</p>}
    </div>
  )
}