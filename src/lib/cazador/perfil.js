// Perfil de importador: supuestos editables (versionados en cazador_perfil) y el
// texto libre que lee la IA. Todo valor que no esté en el perfil sale de acá.

export const MODELOS_EVALUACION = ['claude-opus-5', 'claude-fable-5-1', 'claude-sonnet-5']

export const SUPUESTOS_POR_DEFECTO = {
  tipoTc: 'oficial',              // oficial | mep | blue
  tc: null,                       // null = el del día (dolarapi)
  factorCostoFob: 1.6,            // prefiltro barato: costo puesto ≈ FOB × factor
  ticketObjetivoUsd: 50,
  capitalDisponibleARS: null,
  topePruebaUsd: 1500,
  topeIaUsd: 20,                  // tope mensual de gasto en IA
  modeloEvaluacion: 'claude-opus-5',
  buscarEnWeb: true,              // investigación web antes de evaluar (regulación, reseñas, tendencias; nunca ML)
  radarWeb: true,                 // en cada barrido, buscar en la web productos en alza (nunca ML) y validarlos con la API de ML
  percentilPrecio: 50,
  umbralesDemanda: { alta: 5000, media: 1000, baja: 100 },
  // Cargos de venta por defecto (se pisan con los de ML cuando hay token)
  venta: { comisionPct: 15, cuotasPct: 0, cargoFijo: 0, envio: 0, adsPct: 7, iibbPct: 3.5, ivaPct: 21 },
  excluirMarcas: [],
  sitesBarrido: ['MLA', 'MLB', 'MLM'],  // Argentina: lo que se busca cada vez más acá, contra la oferta local
  cuotaBase: null,                // null = 5% / 10% / 15%; la recalibra el aprendizaje
  categorias: ['MLA1648', 'MLA1051', 'MLA1000', 'MLA1039', 'MLA1144', 'MLA5725', 'MLA1384'],
}

export const PERFIL_MD_EJEMPLO = `## Rubros
Tecnología: tablets y accesorios, periféricos, cámaras, audio, accesorios para auto. Secundario: bebé con electrónica.

## Capital y pruebas
Primer pedido de prueba chico (20 a 100 unidades). Prefiero MOQ bajo aunque el FOB sea algo más alto.

## Riesgos que acepto
- Homologar en ENACOM solo si el producto lo justifica (lote grande o ticket alto).
- Nada de marcas registradas ni imitaciones.
- Baterías de litio: solo si viajan dentro del equipo.

## Lo que ya me funcionó y lo que no
(Completar: familias de producto que vendieron bien, devoluciones, temporadas.)
`

export function supuestosEfectivos(perfil) {
  const s = perfil?.supuestos || {}
  return {
    ...SUPUESTOS_POR_DEFECTO,
    ...s,
    venta: { ...SUPUESTOS_POR_DEFECTO.venta, ...(s.venta || {}) },
    umbralesDemanda: { ...SUPUESTOS_POR_DEFECTO.umbralesDemanda, ...(s.umbralesDemanda || {}) },
  }
}

// Intervenciones que se deducen de la ficha (determinístico, no lo decide la IA)
export function intervencionesDeFicha({ conectividad = [], voltaje220, contactoAlimentos, juguete } = {}) {
  const out = new Set()
  if (conectividad.some(c => ['wifi', 'bluetooth', 'nfc', '4g', 'radio'].includes(c))) out.add('ENACOM')
  if (voltaje220) out.add('SEGURIDAD_ELECTRICA')
  if (contactoAlimentos) out.add('INAL')
  if (juguete) out.add('JUGUETES')
  return [...out]
}

export const ETAPAS = [
  { id: 'detectado', nombre: 'Detectado' },
  { id: 'enriquecido', nombre: 'Enriquecido' },
  { id: 'origen', nombre: 'Origen y FOB' },
  { id: 'cotizado', nombre: 'Cotizado' },
  { id: 'simulado', nombre: 'Simulado' },
  { id: 'decision', nombre: 'Decisión' },
  { id: 'seguimiento', nombre: 'Seguimiento' },
]

// Etapa a la que pasa un candidato al completar un paso: solo avanza, nunca retrocede.
// Devuelve null si ya está en esa etapa o más adelante.
export function avanzarA(actual, objetivo) {
  const orden = ETAPAS.map(e => e.id)
  return orden.indexOf(objetivo) > orden.indexOf(actual) ? objetivo : null
}

export const DECISIONES = [
  { id: 'traer', nombre: 'Traer', recomendacion: 1 },
  { id: 'testear', nombre: 'Pedir muestra / testear', recomendacion: 2 },
  { id: 'en_espera', nombre: 'En espera', recomendacion: 3 },
  { id: 'descartar', nombre: 'Descartar', recomendacion: 4 },
]

export const MOTIVOS = {
  sin_demanda: 'Sin demanda validada',
  margen: 'Margen insuficiente',
  moq: 'MOQ inviable',
  intervencion: 'Intervención o certificación (ENACOM, etc.)',
  marca: 'Marca registrada o imitación',
  competencia_internacional: 'Competencia internacional más barata',
  competencia: 'Demasiada competencia',
  temporada: 'Temporada',
  capital: 'Capital requerido',
  devoluciones: 'Riesgo de devoluciones',
  ficha_dudosa: 'Ficha del proveedor dudosa',
  ticket_bajo: 'Ticket bajo',
  oportunidad: 'Buena oportunidad',
  otro: 'Otro',
}
