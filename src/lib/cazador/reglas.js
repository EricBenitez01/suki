// Reglas duras del cerebro: se evalúan antes de gastar IA.
// Cada regla es un dato editable (tabla cazador_reglas): { clave, valor, modo, activo }
//   modo 'excluir' → el candidato no pasa
//   modo 'marcar'  → pasa, con una advertencia visible
// Si falta el dato para evaluar una regla, no se excluye: queda en `sinDato`.

export const REGLAS_POR_DEFECTO = [
  { clave: 'margen_min_s_precio', valor: 20, modo: 'excluir', activo: true },
  { clave: 'margen_min_s_costo', valor: 50, modo: 'excluir', activo: true },
  { clave: 'ticket_min_usd', valor: 15, modo: 'marcar', activo: true },
  { clave: 'peso_max_courier_kg', valor: 2, modo: 'marcar', activo: true },
  { clave: 'capital_max_prueba_usd', valor: 1500, modo: 'excluir', activo: true },
  { clave: 'competidores_max', valor: 60, modo: 'marcar', activo: true },
  { clave: 'internacionales_max_pct', valor: 70, modo: 'marcar', activo: true },
  { clave: 'demanda_min_mes', valor: 20, modo: 'excluir', activo: true },
  { clave: 'excluir_marcas_registradas', valor: true, modo: 'excluir', activo: true },
  { clave: 'bateria_litio', valor: true, modo: 'marcar', activo: true },
  { clave: 'intervenciones', valor: ['ENACOM', 'SEGURIDAD_ELECTRICA', 'ANMAT', 'INAL', 'JUGUETES'], modo: 'marcar', activo: true },
  { clave: 'categorias_excluidas', valor: [], modo: 'excluir', activo: true },
]

// Dos decimales debajo de 1 (0,25 kg no es 0,3 kg)
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('es-AR', { maximumFractionDigits: Math.abs(n) < 1 ? 2 : 1 }))

// ctx: { candidato, simulacion, costeo, mercado, ventasMes, tc }
const EVALUADORES = {
  margen_min_s_precio: (v, { simulacion }) => {
    const m = simulacion?.margen?.margenSPrecio
    return m == null ? null : { ok: m >= v, mensaje: `Margen sobre precio ${fmt(m)}% (mínimo ${v}%)` }
  },
  margen_min_s_costo: (v, { simulacion }) => {
    const m = simulacion?.margen?.margenSCosto
    return m == null ? null : { ok: m >= v, mensaje: `Margen sobre costo ${fmt(m)}% (mínimo ${v}%)` }
  },
  ticket_min_usd: (v, { simulacion, tc, precio }) => {
    const p = simulacion?.precio ?? precio
    if (!(p > 0) || !(tc > 0)) return null
    const usd = p / tc
    return { ok: usd >= v, mensaje: `Ticket US$${fmt(usd)} (mínimo US$${v})` }
  },
  peso_max_courier_kg: (v, { candidato }) => {
    const kg = candidato?.pesoKg
    return kg == null ? null : { ok: kg <= v, mensaje: `Pesa ${fmt(kg)} kg por unidad (courier hasta ${v} kg)` }
  },
  capital_max_prueba_usd: (v, { costeo, tc }) => {
    const usd = costeo?.ok ? costeo[costeo.recomendado].totalUSD : null
    return usd == null ? null : { ok: usd <= v, mensaje: `La prueba (MOQ) inmoviliza US$${fmt(usd)} (tope US$${v})` }
  },
  competidores_max: (v, { mercado }) => {
    const n = mercado?.nConVentas
    return n == null ? null : { ok: n <= v, mensaje: `${n} competidores con ventas en MLA (máximo ${v})` }
  },
  internacionales_max_pct: (v, { mercado }) => {
    const p = mercado?.pctInternacionales
    return p == null ? null : { ok: p <= v, mensaje: `${fmt(p)}% de vendedores internacionales (máximo ${v}%)` }
  },
  demanda_min_mes: (v, { ventasMes }) => {
    const d = ventasMes?.demandaMercado?.base
    return d == null ? null : { ok: d >= v, mensaje: `Demanda estimada del mercado ${fmt(d)} u/mes (mínimo ${v})` }
  },
  excluir_marcas_registradas: (v, { candidato }) => {
    if (!v) return { ok: true }
    if (candidato?.marcaRegistrada == null) return null
    return { ok: !candidato.marcaRegistrada, mensaje: candidato.marcaRegistrada ? `Usa una marca registrada (${candidato.marca || 'sin nombre'})` : 'Genérico o marca propia' }
  },
  bateria_litio: (v, { candidato }) => {
    if (!v) return { ok: true }
    if (candidato?.bateriaLitio == null) return null
    return { ok: !candidato.bateriaLitio, mensaje: candidato.bateriaLitio ? 'Tiene batería de litio: viaja como carga peligrosa' : 'Sin batería de litio' }
  },
  intervenciones: (lista, { candidato }) => {
    const tiene = candidato?.intervenciones
    if (tiene == null) return null
    const choques = tiene.filter(i => lista.includes(i))
    return { ok: !choques.length, mensaje: choques.length ? `Requiere ${choques.join(', ')}` : 'Sin intervenciones marcadas' }
  },
  categorias_excluidas: (lista, { candidato }) => {
    const cat = candidato?.categoriaMla
    if (!lista?.length) return { ok: true }
    if (!cat) return null
    return { ok: !lista.includes(cat), mensaje: `Categoría ${cat}` }
  },
}

export function evaluarReglas(reglas = REGLAS_POR_DEFECTO, ctx = {}) {
  const res = { pasa: true, excluidoPor: [], marcas: [], cumple: [], sinDato: [] }
  for (const r of reglas) {
    if (!r.activo) continue
    const evaluar = EVALUADORES[r.clave]
    if (!evaluar) { res.sinDato.push({ clave: r.clave, mensaje: 'Regla desconocida' }); continue }
    const out = evaluar(r.valor, ctx)
    if (out == null) { res.sinDato.push({ clave: r.clave, mensaje: 'Falta el dato para evaluarla' }); continue }
    const item = { clave: r.clave, mensaje: out.mensaje, modo: r.modo }
    // Las reglas apagadas por valor (p. ej. lista vacía) no se listan como cumplidas
    if (out.ok) { if (out.mensaje) res.cumple.push(item) }
    else if (r.modo === 'excluir') { res.excluidoPor.push(item); res.pasa = false }
    else res.marcas.push(item)
  }
  return res
}

export const CLAVES_REGLAS = Object.keys(EVALUADORES)
