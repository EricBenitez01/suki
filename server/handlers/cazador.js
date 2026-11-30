// /api/cazador/[accion] — una sola función de Vercel para todas las acciones del Cazador
// (el plan Hobby limita la cantidad de funciones).
import { timingSafeEqual } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import { HttpError, responderError, bearer, exigirMetodo, exigirEscritura } from '../http.js'
import { clienteServicio, usuarioDeRequest } from '../supabase.js'
import { crearMeli, repoConexiones } from '../meli.js'
import { datosCazador, clienteUsuario, datosIA } from '../cazador/datos.js'
import { crearIA } from '../cazador/ia.js'
import { crearWorker } from '../cazador/barrido.js'
import { datosWorker } from '../cazador/datos-worker.js'
import { crearDescargador } from '../cazador/scraper/descarga.js'
import { parsearLink } from '../cazador/links.js'
import { filaCotizacion, cambiosCandidato } from '../cazador/extraccion.js'
import * as ml from '../cazador/ml.js'
import { analizarDesdeFilas, reglasDeFilas } from '../../src/lib/cazador/entrada.js'
import { supuestosEfectivos, MODELOS_EVALUACION } from '../../src/lib/cazador/perfil.js'
import { seguimientoDesdeOrdenes } from '../../src/lib/cazador/aprendizaje.js'
import { limitesDe, topeIaEfectivo, NOMBRES_PLAN } from '../../src/lib/cazador/planes.js'
import { conOrigen, tituloDesdeUrl } from '../../src/lib/cazador/origen.js'

const MAX_ARCHIVO_BYTES = 8 * 1024 * 1024

function depsPorDefecto(deps) {
  return {
    usuario: req => usuarioDeRequest(req),
    datos: (req, usuario) => datosCazador({ dbUsuario: clienteUsuario(bearer(req)), dbServicio: clienteServicio(), orgId: usuario.orgId }),
    meli: () => crearMeli({ repo: repoConexiones(clienteServicio()) }),
    ia: datos => crearIA({ cliente: new Anthropic(), datos }),
    worker: () => {
      const db = clienteServicio()
      return crearWorker({
        datos: datosWorker(db),
        meli: crearMeli({ repo: repoConexiones(db) }),
        // Radar web de los barridos: solo si hay clave de Anthropic
        ia: process.env.ANTHROPIC_API_KEY ? crearIA({ cliente: new Anthropic(), datos: datosIA(db) }) : null,
        // Scraper de fuentes web (robots.txt, un pedido cada 2 s por sitio, sin hosts privados ni ML)
        web: crearDescargador(),
      })
    },
    secretoCron: process.env.CAZADOR_CRON_SECRET,
    ...deps,
  }
}

// ── acciones ────────────────────────────────────────────────────────────────

// Alta de un candidato desde un link (ML de cualquier país, Amazon, proveedor) o un título
async function ingresar({ body, usuario, datos, meli }) {
  const { url, titulo } = body || {}
  if (!url && !titulo) throw new HttpError(400, 'Pegá un link o escribí el nombre del producto')
  const link = url ? parsearLink(url) : null
  if (link?.tipo === 'invalido') throw new HttpError(400, 'El link no es válido')

  if (link?.url) {
    const existe = await datos.candidatoPorUrl(link.url)
    if (existe) return { candidato: existe, existente: true }
  }

  const fila = {
    titulo: titulo || 'Sin título',
    url_origen: link?.url ?? null,
    origen_ingreso: link ? 'link' : 'manual',
    site_origen: link?.site ?? null,
    ref_origen: link?.id ?? null,
    created_by: usuario.userId,
  }
  const avisos = []
  let observaciones = []

  if (link?.tipo === 'ml_producto') {
    try {
      const p = await ml.get(meli, usuario.orgId, `/products/${link.id}`)
      if (p?.name) Object.assign(fila, { titulo: titulo || p.name, domain_id: p.domain_id || null, imagenes: (p.pictures || []).slice(0, 6).map(x => x.url).filter(Boolean) })
    } catch (err) {
      avisos.push(err.status === 409 ? 'Conectá Mercado Libre para traer los datos del producto' : `No se pudo leer el producto: ${err.message}`)
    }
  } else if (link?.tipo === 'ml_item') {
    try {
      const [item] = await ml.itemsBulk(meli, usuario.orgId, [link.id])
      if (item) {
        Object.assign(fila, ml.fichaDeItem(item), titulo ? { titulo } : {})
        observaciones = ml.observacionesDeItemOrigen(item)
      } else avisos.push('ML no devolvió la publicación')
    } catch (err) {
      avisos.push(err.status === 409 ? 'Conectá Mercado Libre para traer los datos de la publicación' : `No se pudo leer la publicación: ${err.message}`)
    }
  } else if (link && ['amazon', 'alibaba', '1688', 'made_in_china', 'otro'].includes(link.tipo)) {
    avisos.push('Pegá el texto de la ficha o subí la cotización para completar los datos (no se descargan páginas de terceros)')
  }

  // Si no se pudo leer la ficha, el nombre sale del link (en vez de "Sin título")
  if (fila.titulo === 'Sin título' && link?.url) fila.titulo = tituloDesdeUrl(link.url) || fila.titulo
  const candidato = await datos.crearCandidato(fila)
  if (observaciones.length) await datos.agregarObservaciones(observaciones.map(o => ({ ...o, candidato_id: candidato.id, created_by: usuario.userId })))
  return { candidato, avisos }
}

// Extracción con IA de una cotización (texto, PDF o captura)
async function extraer({ body, usuario, datos, ia }) {
  const { candidato_id, texto, archivo, url } = body || {}
  if (archivo?.base64 && Buffer.byteLength(archivo.base64, 'base64') > MAX_ARCHIVO_BYTES) {
    throw new HttpError(413, 'El archivo supera los 8 MB')
  }
  const perfil = await datos.perfilVigente()
  const s = supuestosEfectivos(perfil)
  await exigirCupoPlan({ usuario, datos, operacion: 'extraccion' })
  const { datos: x, costoUsd } = await ia(datos).extraer({ orgId: usuario.orgId, contenido: { texto, archivo }, topeUsd: topeIaEfectivo(usuario.plan, s.topeIaUsd), candidatoId: candidato_id })

  let candidato = candidato_id ? await datos.candidato(candidato_id) : null
  if (!candidato) {
    candidato = await datos.crearCandidato({ titulo: x.producto?.titulo || 'Sin título', origen_ingreso: 'cotizacion', url_origen: url ?? null, created_by: usuario.userId })
  }
  const cotizacion = await datos.crearCotizacion({ ...filaCotizacion(x, { candidatoId: candidato.id, url }), created_by: usuario.userId })
  const cambios = cambiosCandidato(x, candidato)
  if (['detectado', 'enriquecido'].includes(candidato.etapa)) cambios.etapa = 'origen'
  if (Object.keys(cambios).length) candidato = await datos.actualizarCandidato(candidato.id, cambios)
  return { candidato, cotizacion, extraccion: x, costoUsd }
}

// Categoría, equivalente en el catálogo de MLA y competencia; más links de MLA pegados
async function enriquecer({ body, usuario, datos, meli }) {
  const { candidato_id, links_mla = [] } = body || {}
  const candidato = await datos.candidato(candidato_id)
  const cambios = {}
  const avisos = []
  const obs = []

  try {
    if (!candidato.categoria_mla) {
      const cat = await ml.categoriaPara(meli, usuario.orgId, candidato.titulo, 'MLA')
      if (cat) Object.assign(cambios, { categoria_mla: cat.categoria_mla, domain_id: candidato.domain_id ? ml.dominioEnMLA(candidato.domain_id) : cat.domain_id })
    }
    const dominio = cambios.domain_id || ml.dominioEnMLA(candidato.domain_id)
    const catalogo = await ml.catalogoEquivalente(meli, usuario.orgId, candidato.titulo, dominio)
    if (catalogo[0]) {
      const comparables = await ml.competenciaDeProducto(meli, usuario.orgId, catalogo[0].id)
      obs.push(...comparables)
      if (!comparables.length) avisos.push(`El producto de catálogo ${catalogo[0].nombre} no tiene ofertas`)
    } else {
      avisos.push('No hay un producto equivalente en el catálogo de MLA: pegá links de publicaciones comparables')
    }
    const ids = links_mla.map(parsearLink).filter(l => l.tipo === 'ml_item' && l.site === 'MLA').map(l => l.id)
    if (ids.length) obs.push(...(await ml.itemsBulk(meli, usuario.orgId, ids)).map(i => ml.comparableDeItem(i)))
    const agregada = ml.demandaAgregada(obs.filter(o => o.tipo === 'comparable'))
    if (agregada) obs.push(agregada)
  } catch (err) {
    if (err.status === 409) throw new HttpError(409, 'Conectá Mercado Libre para enriquecer con datos de ML', { code: 'ml_no_conectado' })
    throw err
  }

  if (obs.length) await datos.agregarObservaciones(obs.map(o => ({ ...o, candidato_id, created_by: usuario.userId })))
  if (candidato.etapa === 'detectado') cambios.etapa = 'enriquecido'
  const actualizado = Object.keys(cambios).length ? await datos.actualizarCandidato(candidato_id, cambios) : candidato
  return { candidato: actualizado, comparables: obs.filter(o => o.tipo === 'comparable').length, avisos }
}

// Evaluación con IA a partir del análisis del motor
async function evaluar({ body, usuario, datos, ia }) {
  const { candidato_id, tc, unidades } = body || {}
  const candidato = await datos.candidato(candidato_id)
  const [cotizacion, observaciones, perfil, reglas] = await Promise.all([
    datos.ultimaCotizacion(candidato_id), datos.observaciones(candidato_id), datos.perfilVigente(), datos.reglasVigentes(),
  ])
  const ncm = await datos.ncm(candidato.ncm)
  const s = supuestosEfectivos(perfil)
  const analisis = analizarDesdeFilas({ candidato, cotizacion, observaciones, perfil, ncm, reglas, unidades, tc: tc ?? s.tc })
  const parecidas = await datos.decisionesParecidas({ domainId: candidato.domain_id, familiaId: candidato.familia_id, excluirId: candidato.id })

  const paquete = {
    candidato: {
      titulo: candidato.titulo, marca: candidato.marca, marca_registrada: candidato.marca_registrada,
      atributos: candidato.atributos, peso_kg: candidato.peso_kg, bateria_litio: candidato.bateria_litio,
      intervenciones: candidato.intervenciones, riesgos: candidato.riesgos, rol_cuenta: candidato.rol_cuenta,
      site_origen: candidato.site_origen, domain_id: candidato.domain_id, ncm: candidato.ncm,
    },
    cotizacion: cotizacion && {
      escalones: cotizacion.escalones, moq: cotizacion.moq, certificaciones: cotizacion.certificaciones,
      advertencias: cotizacion.advertencias, verificado: cotizacion.verificado, proveedor_anios: cotizacion.proveedor_anios,
      proveedor_rating: cotizacion.proveedor_rating, pct_despacho_a_tiempo: cotizacion.pct_despacho_a_tiempo,
    },
    analisis: {
      faltan: analisis.faltan, precioVenta: analisis.precioVenta, mercado: analisis.mercado, ventasMes: analisis.ventasMes,
      costeo: analisis.costeo.ok ? {
        unidades: analisis.costeo.unidades, fobUnit: analisis.costeo.fobUnit, recomendado: analisis.costeo.recomendado,
        courier: { costoUnitNetoARS: analisis.costeo.courier.costoUnitNetoARS, tiempo: analisis.costeo.courier.tiempo },
        maritimo: { costoUnitNetoARS: analisis.costeo.maritimo.costoUnitNetoARS, tiempo: analisis.costeo.maritimo.tiempo },
      } : analisis.costeo,
      simulacion: analisis.simulacion.ok ? {
        margen: analisis.simulacion.margen, capitalInmovilizadoARS: analisis.simulacion.capitalInmovilizadoARS,
        mesesParaVender: analisis.simulacion.mesesParaVender, roiLotePct: analisis.simulacion.roiLotePct,
        sensibilidadTC: analisis.simulacion.sensibilidadTC,
      } : null,
      reglas: analisis.reglas, puntajeMotor: analisis.puntaje, recomendacionMotor: analisis.recomendacion, supuestos: analisis.supuestos,
    },
    origen: observaciones.filter(o => o.tipo === 'precio_origen' || (o.site_id && o.site_id !== 'MLA')).slice(0, 10)
      .map(o => ({ tipo: o.tipo, site: o.site_id, precio: o.precio, moneda: o.moneda, valor: o.valor })),
    ncm: ncm && { ncm: ncm.ncm, di_pct: ncm.di_pct, intervenciones: ncm.intervenciones, notas: ncm.notas },
    decisiones_parecidas: parecidas.map(d => ({ producto: d.candidato?.titulo, decision: d.decision, motivo: d.motivo_codigo, detalle: d.motivo_texto })),
  }

  await exigirCupoPlan({ usuario, datos, operacion: 'evaluacion' })
  const modelo = MODELOS_EVALUACION.includes(s.modeloEvaluacion) ? s.modeloEvaluacion : MODELOS_EVALUACION[0]
  const evaluacion = await ia(datos).evaluar({
    orgId: usuario.orgId, candidatoId: candidato_id, paquete, perfilMd: perfil?.contenido_md, reglas: reglasDeFilas(reglas),
    modelo, topeUsd: topeIaEfectivo(usuario.plan, s.topeIaUsd), investigarWeb: s.buscarEnWeb !== false,
  })
  await datos.actualizarCandidato(candidato_id, {
    analisis: conOrigen(analisis, candidato.analisis), score_total: analisis.puntaje.total, recomendacion: analisis.recomendacion,
    ...(candidato.etapa !== 'decision' && candidato.etapa !== 'seguimiento' && analisis.simulacion.ok ? { etapa: 'simulado' } : {}),
  })
  return { evaluacion, analisis }
}

// Corrida manual: con un barrido guardado o eligiendo países y categorías en el momento
async function correrBarrido({ body, usuario, datos, worker }) {
  const { barrido_id, sites, categorias, tc, solo_fuentes, busqueda } = body || {}
  const barrido = barrido_id ? await datos.barrido(barrido_id) : null // RLS: solo de la propia org
  const run = await worker().iniciarRun({ orgId: usuario.orgId, barrido, sites, categorias, modo: 'manual', userId: usuario.userId, tc, soloFuentes: solo_fuentes === true, busqueda: typeof busqueda === 'string' ? busqueda : null })
  return { run, aviso: busqueda ? 'La búsqueda quedó en cola: los productos aparecen en Nuevos en unos minutos.' : 'El barrido quedó en cola: se procesa en los próximos minutos.' }
}

// Ventas reales del mes (órdenes pagas de ML) contra lo simulado, para los importados
async function seguimiento({ body, usuario, datos, meli }) {
  const mes = /^\d{4}-\d{2}$/.test(body?.mes || '') ? body.mes : new Date().toISOString().slice(0, 7)
  const [anio, m] = mes.split('-').map(Number)
  const desde = `${mes}-01T00:00:00.000-03:00`
  const hasta = `${m === 12 ? anio + 1 : anio}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T00:00:00.000-03:00`

  const candidatos = await datos.candidatosEnSeguimiento()
  if (!candidatos.length) return { filas: [], aviso: 'No hay candidatos importados en seguimiento' }
  const productos = await datos.productos(candidatos.map(c => c.producto_id))
  const simuladas = await datos.ventasSimuladas(candidatos.map(c => c.id))
  const conItem = candidatos.map(c => ({
    ...c,
    ml_item_id: productos.find(p => p.id === c.producto_id)?.ml_item_id ?? null,
    ventas_base: simuladas.find(s => s.candidato_id === c.id)?.ventas_base ?? null,
  }))

  const estado = await meli.estado(usuario.orgId)
  if (!estado.connected) throw new HttpError(409, 'Conectá Mercado Libre para traer las ventas', { code: 'ml_no_conectado' })
  const ordenes = []
  for (let offset = 0; offset < 1000; offset += 50) {
    const data = await ml.get(meli, usuario.orgId, `/orders/search?seller=${estado.user_id}&order.status=paid&order.date_closed.from=${encodeURIComponent(desde)}&order.date_closed.to=${encodeURIComponent(hasta)}&sort=date_desc&limit=50&offset=${offset}`)
    ordenes.push(...(data?.results || []))
    if (offset + 50 >= (data?.paging?.total || 0)) break
  }
  const filas = seguimientoDesdeOrdenes({ candidatos: conItem, ordenes, mes: `${mes}-01` })
  await datos.guardarSeguimiento(filas)
  const sinPublicacion = conItem.filter(c => !c.ml_item_id).length
  return { filas, ordenes: ordenes.length, aviso: sinPublicacion ? `${sinPublicacion} importados todavía no tienen la publicación de ML vinculada en el catálogo` : null }
}

async function estadoIA({ datos, usuario }) {
  const perfil = await datos.perfilVigente()
  const s = supuestosEfectivos(perfil)
  return {
    gastoMesUsd: await datos.gastoIaMes(usuario.orgId),
    topeUsd: topeIaEfectivo(usuario.plan, s.topeIaUsd),
    modeloEvaluacion: s.modeloEvaluacion,
    plan: usuario.plan,
    limites: limitesDe(usuario.plan),
    uso: await datos.usoMes(usuario.orgId),
  }
}

// Límite mensual de llamadas a la IA según el plan
async function exigirCupoPlan({ usuario, datos, operacion }) {
  const limite = limitesDe(usuario.plan)[operacion === 'evaluacion' ? 'evaluacionesMes' : 'extraccionesMes']
  if (limite == null) return
  const uso = (await datos.usoMes(usuario.orgId))[operacion] || 0
  if (uso >= limite) {
    throw new HttpError(402, `Llegaste a las ${limite} ${operacion === 'evaluacion' ? 'evaluaciones' : 'lecturas de cotizaciones'} del mes de tu plan ${NOMBRES_PLAN[usuario.plan] || usuario.plan}`, { code: 'plan_limite' })
  }
}

const ACCIONES = {
  ingresar: { metodo: 'POST', escribe: true, fn: ingresar },
  extraer: { metodo: 'POST', escribe: true, fn: extraer },
  enriquecer: { metodo: 'POST', escribe: true, fn: enriquecer },
  evaluar: { metodo: 'POST', escribe: true, fn: evaluar },
  'estado-ia': { metodo: 'GET', escribe: false, fn: estadoIA },
  'barrido-correr': { metodo: 'POST', escribe: true, fn: correrBarrido },
  seguimiento: { metodo: 'POST', escribe: true, fn: seguimiento },
}

export function handlerCazador(deps = {}) {
  const d = depsPorDefecto(deps)
  return async (req, res) => {
    try {
      // El cron (pg_cron + pg_net) entra con un secreto, sin usuario
      if (req.query?.accion === 'tick') {
        exigirMetodo(req, 'POST')
        const recibido = Buffer.from(String(req.headers?.['x-cazador-cron'] || ''))
        const esperado = Buffer.from(String(d.secretoCron || ''))
        if (!esperado.length || recibido.length !== esperado.length || !timingSafeEqual(recibido, esperado)) {
          throw new HttpError(401, 'No autorizado')
        }
        return res.status(200).json(await d.worker().tick())
      }
      const accion = ACCIONES[req.query?.accion]
      if (!accion) throw new HttpError(404, 'Acción desconocida')
      exigirMetodo(req, accion.metodo)
      const usuario = await d.usuario(req)
      if (!limitesDe(usuario.plan).cazador) {
        throw new HttpError(402, 'Tu plan no incluye el Cazador de productos', { code: 'plan_sin_cazador' })
      }
      if (accion.escribe) exigirEscritura(usuario)
      const datos = d.datos(req, usuario)
      const out = await accion.fn({ body: req.body, usuario, datos, meli: d.meli(), ia: d.ia, worker: d.worker })
      return res.status(200).json(out)
    } catch (err) {
      return responderError(res, err)
    }
  }
}
