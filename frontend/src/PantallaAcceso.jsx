import AccesoVesMove from './AccesoVesMove.jsx'
import './PantallaAcceso.css'

export default function PantallaAcceso() {
  function volverAlMapa(evento) {
    evento.currentTarget.closest('dialog')?.close()
    if (!['#mapa', '#rutas', '#trafico'].includes(window.location.hash)) window.location.hash = 'mapa'
  }

  return (
    <dialog
      id="pantalla-acceso"
      className="pantalla-acceso"
      aria-label="Acceso a VesMove"
    >
      <div className="pantalla-acceso-contenido">
        <AccesoVesMove volverAlMapa={volverAlMapa} />
      </div>
    </dialog>
  )
}