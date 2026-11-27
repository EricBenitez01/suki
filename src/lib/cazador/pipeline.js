// Análisis completo de un candidato, de punta a punta y sin efectos secundarios.
// Lo usa la UI (al instante) y el servidor (barridos). Cada número viene con su fuente.
import { costear, fobParaCantidad } from './costos.js'
import { estadisticasPrecios, precioEnPercentil, posicionPrecio } from './precios.js'
import { estimarVentasMes } from './demanda.js'
import { simularLote } from './simulacion.js'
import { evaluarReglas, REGLAS_POR_DEFECTO } from './reglas.js'
import { calcularPuntaje, recomendacionDesdePuntaje, PESOS_POR_DEFECTO } from './puntaje.js'

export function analizarCandidato({
  candidato = {},
  cotizacion,
  unidades,
  tributos = {},
  logistica = {},
  comparables = [],
  observaciones = [],
  venta = {},
  perfil = {},
  reglas = REGLAS_POR_DEFECTO,
  pesos = PESOS_POR_DEFECTO,
}) {
  const tc = perfil.tc
  const faltan = []

  const costeo = cotizacion ? costear({ cotizacion, unidades, tc, tributos, logistica }) : { ok: false, faltan: ['cotización del proveedor'] }
  if (!costeo.ok) faltan.push(...(costeo.faltan || []), ...(costeo.bajoMOQ ? [`llegar al MOQ (${costeo.moq} u)`] : []))

  const mercado = estadisticasPrecios(comparables, { excluirMarcas: perfil.excluirMarcas || [] })
  const percentil = venta.percentil ?? 50
  const precioMercado = precioEnPercentil(mercado, percentil)
  const precio = venta.precio ?? precioMercado
  const precioVenta = {
    valor: precio ?? null,
    fuente: venta.precio != null
      ? 'precio cargado a mano'
      : mercado.n ? `p${percentil} de ${mercado.n} publicaciones comparables con ventas` : null,
    confianza: venta.precio != null ? 'manual' : mercado.confianza,
  }
  if (!(precio > 0)) faltan.push('precio de venta (comparables o manual)')

  const ventasMes = estimarVentasMes(observaciones, {
    competidores: mercado.nConVentas || null,
    posicionPrecio: posicionPrecio(precio, mercado),
    pctInternacionales: mercado.pctInternacionales,
    cuotaBase: perfil.cuotaBase,
  })

  const simulacion = costeo.ok && precio > 0
    ? simularLote({ costeo, venta: { ...venta, precio }, ventasMes })
    : { ok: false }

  // Precio y FOB sueltos: ticket y brecha se pueden medir aunque falte el costeo completo (p. ej. el NCM)
  const fobUnit = costeo.ok ? costeo.fobUnit : fobParaCantidad(cotizacion?.escalones, unidades)?.fobUnit ?? null
  const ctx = {
    candidato, simulacion: simulacion.ok ? simulacion : null, costeo, mercado: mercado.nTotal ? mercado : null,
    ventasMes, tc, perfil, precio: precio > 0 ? precio : null, fobUnit,
  }
  const resultadoReglas = evaluarReglas(reglas, ctx)
  const puntaje = calcularPuntaje(ctx, pesos)

  return {
    costeo,
    mercado,
    precioVenta,
    ventasMes,
    simulacion,
    reglas: resultadoReglas,
    puntaje,
    recomendacion: recomendacionDesdePuntaje(puntaje.total, {
      pasaReglas: resultadoReglas.pasa, conMargen: simulacion.ok, cobertura: puntaje.cobertura,
    }),
    faltan,
    supuestos: {
      tc, tipoTc: perfil.tipoTc || null, percentil, unidades,
      venta: { cargos: venta.cargos || null, adsPct: venta.adsPct ?? 0, ivaPct: venta.ivaPct ?? null, iibbPct: venta.iibbPct ?? 0 },
    },
  }
}
