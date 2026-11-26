import { RECOMENDACIONES } from '../../lib/cazador/puntaje.js'

export function BadgeRecomendacion({ valor }) {
  if (!valor) return null
  return <span className={`cz-badge r${valor}`}>{valor}. {RECOMENDACIONES[valor]}</span>
}
