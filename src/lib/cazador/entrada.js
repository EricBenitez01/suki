// Convierte filas de la base (cazador_*) en la entrada de analizarCandidato().
// Lo usan la UI y el servidor para que los dos calculen exactamente lo mismo.
import { supuestosEfectivos } from './perfil.js'
import { analizarCandidato } from './pipeline.js'
import { REGLAS_POR_DEFECTO } from './reglas.js'
import { PESOS_POR_DEFECTO } from './puntaje.js'

export function cotizacionDeFila(f) {
  if (!f) return null
  return {
    escalones: (f.escalones || []).map(e => ({ desde: Number(e.desde), hasta: e.hasta == null ? null : Number(e.hasta), fobUsd: Number(e.fobUsd ?? e.fob_usd) })),
    pesoUnitKg: num(f.peso_unit_kg),
    medidasUnitCm: f.medidas_unit_cm?.map(Number) || null,
    unidPorCaja: num(f.unid_por_caja),
    pesoCajaKg: num(f.peso_caja_kg),
    medidasCajaCm: f.medidas_caja_cm?.map(Number) || null,
  }
}

export function candidatoDeFila(f = {}) {
  return {
    titulo: f.titulo,
    marca: f.marca,
    marcaRegistrada: f.marca_registrada,
    pesoKg: num(f.peso_kg),
    bateriaLitio: f.bateria_litio,
    intervenciones: f.intervenciones,
    riesgos: f.riesgos && Object.keys(f.riesgos).length ? f.riesgos : null,
    categoriaMla: f.categoria_mla,
    rolCuenta: f.rol_cuenta,
  }
}

const num = v => (v === null || v === undefined || v === '' ? null : Number(v))

// observaciones → comparables (tipo 'comparable') y señales de demanda
export function separarObservaciones(filas = []) {
  const comparables = []
  const demanda = []
  for (const o of filas) {
    if (o.tipo === 'comparable') {
      comparables.push({
        precio: num(o.precio),
        vendidos: num(o.valor),
        marca: o.metricas?.marca,
        internacional: !!o.metricas?.internacional,
        full: !!o.metricas?.full,
        ref: o.ref_externa,
        titulo: o.metricas?.titulo,
      })
    } else if (['mensual', 'delta', 'acumulado'].includes(o.tipo) && (!o.site_id || o.site_id === 'MLA')) {
      demanda.push({ tipo: o.tipo, valor: num(o.valor), dias: o.dias, antiguedadMeses: num(o.antiguedad_meses), fuente: o.fuente })
    }
  }
  return { comparables, demanda }
}

// Tributos de importación: fila NCM propia > base > lo cargado en la simulación
export function tributosDeNcm(fila, extra = {}) {
  if (!fila) return { ...extra }
  const t = {
    di: num(fila.di_pct),
    tasaEstadisticaPct: num(fila.te_pct),
    ivaPct: num(fila.iva_pct),
    ivaAdicionalPct: num(fila.iva_adic_pct),
    gananciasPct: num(fila.ganancias_pct),
    iibbPct: num(fila.iibb_pct),
  }
  return { ...Object.fromEntries(Object.entries(t).filter(([, v]) => v != null)), ...extra }
}

export function reglasDeFilas(filas) {
  const filtros = (filas || []).filter(r => r.tipo === 'filtro')
  if (!filtros.length) return REGLAS_POR_DEFECTO
  const porClave = new Map(REGLAS_POR_DEFECTO.map(r => [r.clave, r]))
  for (const f of filtros) porClave.set(f.clave, { clave: f.clave, valor: f.valor, modo: f.modo || 'marcar', activo: f.activo })
  return [...porClave.values()]
}

export function pesosDeFilas(filas) {
  const pesos = { ...PESOS_POR_DEFECTO }
  for (const f of (filas || []).filter(r => r.tipo === 'peso')) if (f.activo) pesos[f.clave] = Number(f.valor)
  return pesos
}

// Arma todo y corre el pipeline. unidades por defecto: la del MOQ.
export function analizarDesdeFilas({ candidato, cotizacion, observaciones, perfil, ncm, reglas, unidades, tc, venta = {} }) {
  const s = supuestosEfectivos(perfil)
  const cot = cotizacionDeFila(cotizacion)
  const moq = cot?.escalones?.length ? Math.min(...cot.escalones.map(e => e.desde)) : null
  const { comparables, demanda } = separarObservaciones(observaciones)
  // La alícuota de IVA de la venta sigue a la del NCM (10,5% o 21%)
  const ivaVenta = num(ncm?.iva_pct) ?? s.venta.ivaPct
  return analizarCandidato({
    candidato: candidatoDeFila(candidato),
    cotizacion: cot,
    unidades: unidades ?? cotizacion?.moq ?? moq,
    tributos: tributosDeNcm(ncm),
    comparables,
    observaciones: demanda,
    venta: {
      percentil: s.percentilPrecio,
      cargos: { comisionPct: s.venta.comisionPct, cuotasPct: s.venta.cuotasPct, cargoFijo: s.venta.cargoFijo, envio: s.venta.envio },
      adsPct: s.venta.adsPct,
      iibbPct: s.venta.iibbPct,
      ivaPct: ivaVenta,
      ...venta,
    },
    perfil: { tc: tc ?? s.tc, tipoTc: s.tipoTc, capitalDisponibleARS: s.capitalDisponibleARS, excluirMarcas: s.excluirMarcas, cuotaBase: s.cuotaBase },
    reglas: reglasDeFilas(reglas),
    pesos: pesosDeFilas(reglas),
  })
}
