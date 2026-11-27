// Prompts y esquemas JSON de la IA del Cazador.
// Cambiar un prompt o un esquema → subir PROMPT_VERSION (invalida la caché por hash).

export const PROMPT_VERSION = 'cazador-2026-11-27'

const nulo = tipo => ({ anyOf: [{ type: tipo }, { type: 'null' }] })
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const lista = items => ({ type: 'array', items })
const NIVEL = { type: 'string', enum: ['alta', 'media', 'baja'] }

// ──────────────────────────────────────────────────────────────
// Extracción de cotizaciones y fichas de proveedor (modelo chico)
// ──────────────────────────────────────────────────────────────
export const SCHEMA_EXTRACCION = obj({
  producto: obj({
    titulo: { type: 'string' },
    marca: nulo('string'),
    es_generico: nulo('boolean'),
    especificaciones: lista(obj({ nombre: { type: 'string' }, valor: { type: 'string' } })),
    conectividad: lista({ type: 'string', enum: ['wifi', 'bluetooth', 'nfc', '4g', 'radio', 'ninguna'] }),
    bateria_litio: nulo('boolean'),
    voltaje_220: nulo('boolean'),
    contacto_alimentos: nulo('boolean'),
    juguete: nulo('boolean'),
  }),
  proveedor: obj({
    nombre: nulo('string'),
    plataforma: { type: 'string', enum: ['alibaba', '1688', 'made_in_china', 'otro'] },
    anios: nulo('number'),
    rating: nulo('number'),
    pct_despacho_a_tiempo: nulo('number'),
  }),
  escalones: lista(obj({ desde: { type: 'integer' }, hasta: nulo('integer'), fob_usd: { type: 'number' } })),
  moq: nulo('integer'),
  peso_unit_kg: nulo('number'),
  medidas_unit_cm: { anyOf: [lista({ type: 'number' }), { type: 'null' }] },
  unid_por_caja: nulo('integer'),
  peso_caja_kg: nulo('number'),
  medidas_caja_cm: { anyOf: [lista({ type: 'number' }), { type: 'null' }] },
  dias_produccion: nulo('integer'),
  certificaciones: lista({ type: 'string' }),
  contradicciones: lista({ type: 'string' }),
  advertencias: lista({ type: 'string' }),
  confianza: NIVEL,
})

export const SISTEMA_EXTRACCION = `Extraés datos de cotizaciones y fichas de producto de proveedores chinos (Alibaba, 1688, Made-in-China) para un importador argentino.

Reglas:
- Usá solo lo que está en el material. Si un dato no aparece, devolvé null. No estimes pesos ni medidas.
- Precios: FOB en dólares por unidad, por escalón de cantidad (desde, hasta). Si hay descuentos temporales, usá el precio de lista y avisalo en advertencias.
- Marcá en advertencias los precios que no sirven para comprar de verdad: escalones para cantidades absurdas, precios "de anzuelo" muy por debajo del resto, precios de muestra.
- En contradicciones listá datos de la ficha que se contradicen (por ejemplo resolución en el título distinta a la de la ficha, "sin WiFi" pero especificaciones con WiFi, tipo de pantalla).
- Conectividad: lo que el producto realmente trae según la ficha.
- Medidas en centímetros como [largo, ancho, alto]; pesos en kilos.
- Escribí en español rioplatense.`

// ──────────────────────────────────────────────────────────────
// Evaluación de candidatos (modelo más capaz)
// ──────────────────────────────────────────────────────────────
export const SCHEMA_EVALUACION = obj({
  puntaje: { type: 'integer' },
  recomendacion: { type: 'integer', enum: [1, 2, 3, 4] },
  resumen: { type: 'string' },
  fortalezas: lista({ type: 'string' }),
  riesgos: lista(obj({ riesgo: { type: 'string' }, severidad: NIVEL })),
  preguntas_proveedor: lista({ type: 'string' }),
  ncm_sugerido: { anyOf: [obj({ codigo: { type: 'string' }, descripcion: { type: 'string' }, confianza: NIVEL }), { type: 'null' }] },
  intervenciones_probables: lista({ type: 'string' }),
  datos_faltantes: lista({ type: 'string' }),
  cantidad_prueba_sugerida: nulo('integer'),
  explicacion: { type: 'string' },
})

export const SISTEMA_EVALUACION = `Sos el analista de producto de un importador que vende en Mercado Libre Argentina. Evaluás si conviene importar un candidato y lo explicás para que el dueño decida. Nunca decidís vos: recomendás.

Escala de recomendación: 1 = traer, 2 = pedir muestra o testear con un lote chico, 3 = en espera (falta algo o depende de una condición), 4 = descartar.
Puntaje de 0 a 100: qué tan buena es la oportunidad para este importador, no en general.

Cómo trabajar:
- Basate en los números del análisis (costeo, margen, demanda en rango, competencia) y decí de dónde sale cada conclusión. Si un dato es una estimación con confianza baja, tratalo como tal.
- Aplicá el perfil del importador y sus reglas. Si una regla dura excluye al candidato, la recomendación es 4 salvo que expliques por qué la regla no aplica.
- Usá las decisiones pasadas parecidas como referencia del criterio del dueño.
- Si viene investigacion_web, usala para regulación, reseñas y tendencias, y nombrá la fuente. No la uses para precios ni ventas: esos salen del análisis.
- Riesgos típicos en Argentina: homologación ENACOM (WiFi, Bluetooth, radio), Seguridad Eléctrica (220 V), INAL/ANMAT (contacto con alimentos), certificación de juguetes, baterías de litio (carga peligrosa), marcas registradas, devoluciones, estacionalidad, vendedores internacionales más baratos.
- NCM: sugerí la posición arancelaria más probable con su confianza. Es una sugerencia: la confirma el despachante.
- Preguntas para el proveedor: concretas, para cerrar los datos que faltan o las contradicciones de la ficha.
- Escribí en español rioplatense, claro y sin relleno.`

// ──────────────────────────────────────────────────────────────
// Investigación web previa a la evaluación (modelo intermedio + búsqueda)
// ──────────────────────────────────────────────────────────────
export const SISTEMA_INVESTIGACION = `Investigás en la web un producto que un importador argentino evalúa traer de China para vender en Mercado Libre Argentina. Hacé como mucho 3 búsquedas y devolvé solo lo que encuentres con fuente.

Qué buscar, en este orden:
- Regulación en Argentina para este tipo de producto: homologación ENACOM, Seguridad Eléctrica, INAL/ANMAT, certificación de juguetes, baterías de litio, licencias o restricciones de importación.
- Fallas y quejas frecuentes en reseñas: anticipan devoluciones y reclamos de garantía.
- Si el producto está en alza o en caída en otros mercados.

Reglas:
- No busques precios ni ventas en Mercado Libre: esos datos llegan por su API oficial.
- No inventes. Si no encontrás algo, decilo en una línea.
- Respondé en español rioplatense, en viñetas cortas agrupadas por tema, sin introducción ni cierre.`

export function consultaInvestigacion({ candidato = {}, ncm } = {}) {
  const datos = {
    producto: candidato.titulo, marca: candidato.marca, ncm: ncm?.ncm || candidato.ncm,
    intervenciones_conocidas: candidato.intervenciones, bateria_litio: candidato.bateria_litio,
    atributos: candidato.atributos && JSON.stringify(candidato.atributos).slice(0, 1500),
  }
  return `Investigá este producto:\n${JSON.stringify(datos, null, 2)}`
}

export function contextoOrg({ perfilMd, reglas }) {
  return `# Perfil del importador\n${perfilMd || '(sin completar)'}\n\n# Reglas vigentes\n${JSON.stringify(reglas, null, 2)}`
}
