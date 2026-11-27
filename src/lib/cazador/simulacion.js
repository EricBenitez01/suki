// Simulación de un lote: margen por unidad, tiempo para vender, capital, retorno,
// punto de equilibrio y sensibilidad al tipo de cambio.
import { margenML, netoMLDesdeCargos } from '../pricing-ml.js'

export const SENSIBILIDAD_TC = [-10, 0, 10, 20]

// costeo: salida de costear(). venta: { precio, netoML? | cargos?, adsPct, ivaPct, iibbPct }
// ventasMes: salida de estimarVentasMes()
export function simularLote({ costeo, modo = costeo?.recomendado, venta, ventasMes, sensibilidad = SENSIBILIDAD_TC }) {
  if (!costeo?.ok) return { ok: false, motivo: 'Falta cotizar el candidato' }
  const c = costeo[modo]
  if (!c) return { ok: false, motivo: `Modo de envío desconocido: ${modo}` }
  const { precio, cargos, adsPct = 0, ivaPct, iibbPct = 0 } = venta || {}
  if (!(precio > 0)) return { ok: false, motivo: 'Falta el precio de venta' }
  const netoML = venta.netoML ?? netoMLDesdeCargos({ precio, ...(cargos || {}) })
  const unidades = costeo.unidades

  const margen = margenML({ precio, netoML, adsPct, ivaPct, iibbPct, costoUnitARS: c.costoUnitNetoARS })
  const capital = c.desembolsoARS
  const utilidadLote = margen.margen * unidades
  const meses = v => (v > 0 ? unidades / v : null)
  const tiempo = ventasMes
    ? { pesimista: meses(ventasMes.pesimista), base: meses(ventasMes.base), optimista: meses(ventasMes.optimista) }
    : null
  const roiLote = capital > 0 ? (utilidadLote / capital) * 100 : null

  // Todos los costos del costeo están en dólares: se mueven con el tipo de cambio
  const tcBase = costeo.inputs.tc
  const sens = sensibilidad.map(delta => {
    const m = margenML({ precio, netoML, adsPct, ivaPct, iibbPct, costoUnitARS: c.costoUnitNetoARS * (1 + delta / 100) })
    return { deltaPct: delta, tc: tcBase * (1 + delta / 100), margen: m.margen, margenSPrecio: m.margenSPrecio, estado: m.estado }
  })

  return {
    ok: true,
    modo,
    unidades,
    precio,
    netoML,
    margen,
    capitalInmovilizadoARS: capital,
    utilidadLoteARS: utilidadLote,
    roiLotePct: roiLote,
    roiMensualPct: roiLote != null && tiempo?.base ? roiLote / Math.max(tiempo.base, 1) : null,
    mesesParaVender: tiempo,
    // Unidades a vender para cubrir el costo neto del lote (con los créditos fiscales computados)
    puntoEquilibrioNetoU: margen.netoSinIVA > 0 ? Math.ceil((c.costoUnitNetoARS * unidades) / margen.netoSinIVA) : null,
    // Unidades a vender para recuperar la plata que salió (sin contar créditos fiscales a recuperar)
    puntoEquilibrioU: margen.netoSinIVA > 0 ? Math.ceil(capital / margen.netoSinIVA) : null,
    // Tipo de cambio en el que el margen llega a cero
    tcEquilibrio: margen.netoSinIVA > 0 ? tcBase * (margen.netoSinIVA / c.costoUnitNetoARS) : null,
    sensibilidadTC: sens,
  }
}
