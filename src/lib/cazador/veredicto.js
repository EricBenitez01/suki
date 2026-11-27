// Veredicto del candidato en palabras: qué conviene, por qué y qué lo cambiaría.
// Sale del análisis del motor (no de la IA) y va arriba de todo en el detalle.
import { precioObjetivo } from '../pricing-ml.js'
import { RECOMENDACIONES } from './puntaje.js'

const num = (n, dec = 1) => Number(n).toLocaleString('es-AR', { maximumFractionDigits: dec })
const pct = n => `${num(n)} %` // sin corte entre el número y el %
const ars = n => `$ ${Math.round(n).toLocaleString('es-AR')}`
const usd = n => `US$ ${Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const TITULOS = {
  1: m => `Conviene traerlo: margen de ${pct(m)}`,
  2: m => `Conviene probar con un lote chico: margen de ${pct(m)}`,
  3: m => `Todavía no: margen de ${pct(m)}`,
  4: m => `No conviene así: el margen queda en ${pct(m)}`,
}

// analisis: salida de analizarCandidato. minSPrecio / minSCosto: los mínimos de las reglas del perfil.
export function veredictoDe(analisis, { minSPrecio = 20, minSCosto = 50 } = {}) {
  const rec = analisis?.recomendacion ?? null
  const s = analisis?.simulacion
  const faltan = analisis?.faltan || []
  const reglas = analisis?.reglas || {}
  const incumplidas = [...(reglas.excluidoPor || []), ...(reglas.marcas || [])]
  const base = { rec, etiqueta: rec ? RECOMENDACIONES[rec] : null, faltan }

  if (!s?.ok) {
    return {
      ...base,
      titulo: 'Todavía faltan datos para decidir',
      texto: faltan.length ? `Falta: ${faltan.join(', ')}.` : 'Cargá la cotización del proveedor y el precio de venta.',
      cambiaria: [],
    }
  }

  const m = s.margen.margenSPrecio
  const porque = incumplidas.map(r => r.mensaje).filter(Boolean).slice(0, 2)
  const texto = porque.length
    ? `${porque.join('. ')}.`
    : s.mesesParaVender?.base
      ? `El lote se vendería en ${num(s.mesesParaVender.base)} meses (entre ${num(s.mesesParaVender.optimista)} y ${num(s.mesesParaVender.pesimista)}) y deja ${pct(s.roiLotePct)} de retorno.`
      : `Deja ${pct(s.roiLotePct)} de retorno sobre el capital de la prueba.`

  return { ...base, titulo: (TITULOS[rec] || (x => `Margen de ${pct(x)}`))(m), texto, cambiaria: rec >= 3 ? queLoCambiaria(analisis, { minSPrecio, minSCosto }) : [] }
}

// Hasta tres cambios concretos que llevarían el candidato a cumplir el margen mínimo
export function queLoCambiaria(analisis, { minSPrecio = 20, minSCosto = 50 } = {}) {
  const s = analisis?.simulacion
  const c = analisis?.costeo
  if (!s?.ok || !c?.ok) return []
  const envio = c[c.recomendado]
  const venta = analisis.supuestos?.venta || {}
  const opciones = []

  // Precio al que se llega al margen mínimo con el costo de hoy
  const objetivo = venta.cargos && venta.ivaPct != null
    ? precioObjetivo({ costoUnitARS: envio.costoUnitNetoARS, cargos: venta.cargos, adsPct: venta.adsPct, ivaPct: venta.ivaPct, iibbPct: venta.iibbPct, minSPrecio, minSCosto })
    : null
  if (objetivo?.precio > s.precio) opciones.push(`Vender a ${ars(objetivo.precio)} o más (hoy ${ars(s.precio)})`)

  // FOB máximo para el margen mínimo al precio de hoy (aproximado: el flete no escala con el FOB)
  const precioSinIVA = s.precio / (1 + (Number(venta.ivaPct) || 0) / 100)
  const costoMax = s.margen.netoSinIVA - (minSPrecio / 100) * precioSinIVA
  if (costoMax > 0 && costoMax < envio.costoUnitNetoARS && c.fobUnit > 0) {
    opciones.push(`Bajar el FOB a cerca de ${usd(c.fobUnit * costoMax / envio.costoUnitNetoARS)} por unidad (hoy ${usd(c.fobUnit)})`)
  }

  if ((analisis.reglas?.excluidoPor || []).concat(analisis.reglas?.marcas || []).some(r => r.clave === 'capital_max_prueba_usd')) {
    opciones.push('Negociar un MOQ más chico: la prueba supera tu tope de capital')
  }
  const otroEnvio = c.recomendado === 'courier' ? 'maritimo' : 'courier'
  if (c[otroEnvio] && c[otroEnvio].costoUnitNetoARS < envio.costoUnitNetoARS) {
    opciones.push(`Traerlo por ${otroEnvio === 'maritimo' ? 'marítimo' : 'courier'}: baja el costo a ${ars(c[otroEnvio].costoUnitNetoARS)} por unidad`)
  }
  return opciones.slice(0, 3)
}
