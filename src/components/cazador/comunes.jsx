import { RECOMENDACIONES } from '../../lib/cazador/puntaje.js'
import { ESTADOS } from '../../lib/cazador/perfil.js'
import { SITIOS } from '../../lib/cazador/barridos.js'

// Recomendación del motor en palabras (sin números delante)
export function Veredicto({ valor }) {
  if (!valor) return null
  return <span className={`cz-veredicto r${valor}`}><i aria-hidden="true" />{RECOMENDACIONES[valor]}</span>
}
export const BadgeRecomendacion = Veredicto

// Lo que ya se decidió: se ve distinto de la recomendación para no confundirlos
export function EstadoDecision({ estado }) {
  if (!estado || estado === 'activo') return null
  return <span className={`cz-estado ${estado}`}>{ESTADOS[estado] || estado}</span>
}

// Fecha y hora en 24 h: con es-AR algunos navegadores usan 12 h sin a. m./p. m. y las 00:22 se leen "12:22"
export const fechaHora = f => new Date(f).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function haceCuanto(fecha, ahora = Date.now()) {
  const dias = Math.floor((ahora - new Date(fecha).getTime()) / 864e5)
  if (dias <= 0) return 'hoy'
  if (dias === 1) return 'ayer'
  if (dias < 30) return `hace ${dias} días`
  return new Date(fecha).toLocaleDateString('es-AR')
}

// Por qué apareció el candidato, resumido para la tarjeta
export function senalDe(c) {
  if (c.radar_origen === 'scraper') return c.radar_ml_no_validado ? 'Fuente web · sin validar en ML' : 'Fuente web'
  if (c.radar) return 'Radar web'
  const pais = SITIOS.find(s => s.id === c.site_origen)?.nombre
  if (c.busqueda) return pais ? `Búsqueda · ${pais}` : 'Búsqueda'
  if (c.origen_ingreso === 'barrido') return pais ? `Barrido · ${pais}` : 'Barrido'
  if (c.origen_ingreso === 'planilla') return 'Planilla'
  return pais ? `Cargado · ${pais}` : 'Cargado a mano'
}
export function Senal({ children }) {
  return children ? <span className="cz-senal">{children}</span> : null
}

export function Kpi({ label, value, fuente, destacado = false }) {
  return (
    <div className={`cz-kpi${destacado ? ' destacado' : ''}`}>
      <div className="cz-kpi-label">{label}</div>
      <div className="cz-kpi-value">{value}</div>
      {fuente && <div className="cz-fuente">{fuente}</div>}
    </div>
  )
}
