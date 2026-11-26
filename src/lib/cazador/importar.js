// Importador de la planilla de búsqueda de productos (exportada a CSV).
// Reconoce las columnas por nombre, sin importar mayúsculas ni acentos, así que
// sirve para las distintas pestañas de la planilla.

export function parsearCSV(texto) {
  const filas = []
  let fila = []
  let campo = ''
  let comillas = false
  const sep = detectarSeparador(texto)
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++ }
      else if (c === '"') comillas = false
      else campo += c
    } else if (c === '"') comillas = true
    else if (c === sep) { fila.push(campo); campo = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++
      fila.push(campo); filas.push(fila); fila = []; campo = ''
    } else campo += c
  }
  if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila) }
  return filas.filter(f => f.some(v => v.trim() !== ''))
}

function detectarSeparador(texto) {
  const primera = texto.split(/\r?\n/)[0] || ''
  return (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';' : ','
}

const normalizar = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

// "1,000" "$47,398" "7.50" "1.234,5" "US$ 12" → número
export function parsearNumero(v) {
  let s = String(v ?? '').replace(/us\$|\$|u\b|\s/gi, '').trim()
  if (!s || !/\d/.test(s)) return null
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '')
  else if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.')
  else s = s.replace(/,/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const COLUMNAS = {
  titulo: ['nombre', 'producto'],
  linkProveedor: ['alibaba', 'link proveedor', 'proveedor'],
  fob: ['fob ref. us$', 'fob ref us$', 'fob', 'fob unit. est.', 'precio'],
  moq: ['moq (u)', 'moq'],
  ticket: ['ticket'],
  vendidos: ['vendidos ml aprox', 'unidades vendidas', 'vendidos'],
  demanda: ['demanda ml', 'demanda'],
  competencia: ['competencia ml', 'competencia'],
  funcion: ['funcion', 'función'],
  seleccionado: ['seleccionado'],
  observaciones: ['observaciones'],
  riesgos: ['riesgos'],
  comparativa: ['comparativa en la familia'],
  recomendacion: ['recomendacion', 'recomendación'],
  motivo: ['motivo'],
  cantidad: ['cant.', 'cantidad', 'prueba (u)'],
}

function indices(encabezado) {
  const h = encabezado.map(normalizar)
  const out = {}
  // Los nombres van de más a menos específico: gana el primero que exista
  for (const [campo, nombres] of Object.entries(COLUMNAS)) {
    for (const n of nombres) {
      const i = h.indexOf(normalizar(n))
      if (i >= 0) { out[campo] = i; break }
    }
  }
  return out
}

// "1. Traer 100 u..." → { recomendacion: 1, decision: 'traer' }
export function decisionDeTexto({ recomendacion, seleccionado }) {
  const m = String(recomendacion || '').match(/^\s*([1-4])\s*[.)-]/)
  if (m) {
    const n = Number(m[1])
    return { recomendacion: n, decision: { 1: 'traer', 2: 'testear', 3: 'en_espera', 4: 'descartar' }[n] }
  }
  const s = normalizar(seleccionado)
  if (s === 'no') return { recomendacion: 4, decision: 'descartar' }
  if (s === 'testing' || s === 'testear') return { recomendacion: 2, decision: 'testear' }
  if (s === 'evaluar') return { recomendacion: 3, decision: 'en_espera' }
  return null
}

const PATRONES_MOTIVO = [
  ['sin_demanda', /sin (demanda|ventas)|no hay evidencia|nadie vende/],
  ['moq', /moq/],
  ['intervencion', /enacom|homolog|certific|anmat|\binal\b/],
  ['marca', /marca|licencia|copia/],
  ['competencia_internacional', /internacional/],
  ['margen', /margen|pierde plata|fob (muy )?alto/],
  ['ticket_bajo', /ticket (bajo|deprimido)/],
  ['temporada', /temporada|navidad|verano/],
  ['devoluciones', /devoluc/],
]

// El motivo que aparece primero en el texto
function motivoDeTexto(texto) {
  const t = normalizar(texto)
  let mejor = ['otro', Infinity]
  for (const [motivo, re] of PATRONES_MOTIVO) {
    const i = t.search(re)
    if (i >= 0 && i < mejor[1]) mejor = [motivo, i]
  }
  return mejor[0]
}

// Saca los parámetros de seguimiento (?spm=...) para no duplicar el mismo producto
function limpiarLink(v) {
  const s = String(v || '').trim().split(/\s/)[0]
  if (!/^https?:\/\//.test(s)) return null
  try {
    const u = new URL(s)
    return `${u.origin}${u.pathname}`
  } catch {
    return null
  }
}

// Devuelve candidatos listos para cargar: { candidato, cotizacion?, observaciones[], decision? }
export function filasDePlanilla(texto) {
  const filas = parsearCSV(texto)
  const iEnc = filas.findIndex(f => indices(f).titulo !== undefined)
  if (iEnc < 0) return { items: [], error: 'No encontré la columna "Nombre" o "Producto"' }
  const idx = indices(filas[iEnc])
  const val = (f, k) => (idx[k] === undefined ? '' : String(f[idx[k]] ?? '').trim())
  const items = []
  for (const f of filas.slice(iEnc + 1)) {
    const titulo = val(f, 'titulo')
    if (!titulo) continue
    // Corta al llegar a otra tabla dentro de la misma pestaña (por ejemplo "Prioridades de compra")
    if (f.filter(v => v.trim()).length === 1 && !val(f, 'fob')) break
    const link = limpiarLink(val(f, 'linkProveedor'))
    const fob = parsearNumero(val(f, 'fob'))
    const moq = parsearNumero(val(f, 'moq'))
    const ticket = parsearNumero(val(f, 'ticket'))
    const vendidos = parsearNumero(val(f, 'vendidos'))
    const funcion = normalizar(val(f, 'funcion'))
    const notas = ['observaciones', 'competencia', 'riesgos', 'comparativa'].map(k => val(f, k)).filter(Boolean)
    const dec = decisionDeTexto({ recomendacion: val(f, 'recomendacion'), seleccionado: val(f, 'seleccionado') })
    const textoMotivo = [val(f, 'recomendacion'), val(f, 'motivo'), val(f, 'riesgos')].filter(Boolean).join(' · ')

    items.push({
      candidato: {
        titulo,
        url_origen: link,
        origen_ingreso: 'planilla',
        rol_cuenta: funcion.startsWith('volumen') ? 'volumen' : funcion.startsWith('ticket') ? 'ticket' : null,
        atributos: { ...(val(f, 'demanda') && { demanda_planilla: val(f, 'demanda') }), ...(notas.length && { notas_planilla: notas.join(' | ') }) },
        etapa: dec ? 'decision' : fob ? 'origen' : 'detectado',
        recomendacion: dec?.recomendacion ?? null,
      },
      cotizacion: fob ? {
        plataforma: link && /1688/.test(link) ? '1688' : 'alibaba', url: link,
        escalones: [{ desde: moq || 1, hasta: null, fobUsd: fob }], moq: moq || null, verificado: false,
      } : null,
      observaciones: [
        ...(ticket ? [{ fuente: 'manual', tipo: 'comparable', site_id: 'MLA', precio: ticket, valor: vendidos, metricas: { titulo: 'Ticket de referencia (planilla)' } }] : []),
      ],
      decision: dec ? {
        decision: dec.decision, motivoCodigo: dec.decision === 'descartar' ? motivoDeTexto(textoMotivo) : 'oportunidad',
        motivoTexto: textoMotivo.slice(0, 1000), cantidadPrueba: parsearNumero(val(f, 'recomendacion').match(/(\d+)\s*u\b/)?.[1]) || parsearNumero(val(f, 'cantidad')),
        recomendacionIa: null, origen: 'planilla',
      } : null,
    })
  }
  return { items, columnas: Object.keys(idx) }
}
