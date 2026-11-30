// Prueba de humo de la interfaz: renderiza cada pieza con datos reales del motor
// (sin red ni base) para detectar errores de render.
import { describe, test, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import { ToastProvider } from '../../contexts/ToastContext.jsx'
import { analizarDesdeFilas } from '../../lib/cazador/entrada.js'
import CazadorPanel from './CazadorPanel.jsx'
import PerfilReglas from './PerfilReglas.jsx'
import BarridosPanel, { textoProximo, mercadosDeRun } from './BarridosPanel.jsx'
import AprendizajePanel from './AprendizajePanel.jsx'
import BienvenidaCazador from './BienvenidaCazador.jsx'
import { Ficha, Cotizacion, Mercado, Analisis, EvaluacionIA, Decision, Historial, queFalta } from './CandidatoDetalle.jsx'
import { TarjetaCandidato } from './CazadorPanel.jsx'
import { veredictoDe } from '../../lib/cazador/veredicto.js'

const con = el => renderToString(<ToastProvider>{el}</ToastProvider>)

// Filas sintéticas como las devuelve Supabase
const candidato = { id: 1, titulo: 'Monitor portátil 15,6"', etapa: 'cotizado', estado: 'activo', peso_kg: 1.6, marca_registrada: false, bateria_litio: false, intervenciones: [], riesgos: {}, ncm: '8528.52.00', atributos: {} }
const cotizacion = { id: 2, candidato_id: 1, plataforma: 'alibaba', escalones: [{ desde: 10, hasta: null, fobUsd: 36 }], moq: 10, peso_unit_kg: 1.6, medidas_unit_cm: [40, 28, 4], unid_por_caja: 10, peso_caja_kg: 17, medidas_caja_cm: [45, 32, 42], fuente_dato: 'extraido_ia', verificado: false, advertencias: ['Contradicción: panel'] }
const observaciones = [
  { id: 1, tipo: 'comparable', fuente: 'ml_competencia', precio: 190000, valor: 5000, metricas: { titulo: 'A' }, observado_at: '2026-11-20' },
  { id: 2, tipo: 'comparable', fuente: 'ml_competencia', precio: 240000, valor: 1000, metricas: { titulo: 'B', internacional: true }, observado_at: '2026-11-20' },
  { id: 3, tipo: 'comparable', fuente: 'manual', precio: 210000, valor: 300, metricas: {}, observado_at: '2026-11-20' },
  { id: 4, tipo: 'mensual', fuente: 'nubimetrics', valor: 600, observado_at: '2026-11-21' },
]
const ncm = { ncm: '8528.52.00', di_pct: 0, te_pct: 3, iva_pct: 10.5, iva_adic_pct: 20, ganancias_pct: 6, iibb_pct: 2.5 }

describe('interfaz del Cazador', () => {
  const analisis = analizarDesdeFilas({ candidato, cotizacion, observaciones, ncm, tc: 1500 })

  test('el análisis desde filas de la base simula de punta a punta', () => {
    expect(analisis.faltan).toEqual([])
    expect(analisis.simulacion.ok).toBe(true)
    expect(analisis.precioVenta.valor).toBe(210000)
  })

  test('las secciones de la ficha renderizan', () => {
    const html = con(<>
      <Ficha candidato={candidato} ncmFila={ncm} onGuardar={() => {}} />
      <Cotizacion candidato={candidato} cotizacion={cotizacion} onGuardada={() => {}} />
      <Mercado candidato={candidato} observaciones={observaciones} onCambio={() => {}} />
      <Analisis analisis={analisis} tcInfo={{ tipo: 'oficial', valor: 1500, fuente: 'test' }} unidades={null} setUnidades={() => {}} onGuardar={() => {}} />
      <EvaluacionIA evaluando={false} onEvaluar={() => {}} evaluacion={{ modelo: 'claude-opus-5', created_at: '2026-11-26', costo_usd: 0.12, resultado: { puntaje: 72, recomendacion: 2, resumen: 'Buen ticket', fortalezas: ['Demanda alta'], riesgos: [{ riesgo: 'Panel TN', severidad: 'media' }], preguntas_proveedor: ['¿Hay versión IPS?'], ncm_sugerido: { codigo: '8528.52.00', descripcion: 'Monitores', confianza: 'media' }, intervenciones_probables: [], datos_faltantes: [], cantidad_prueba_sugerida: 30, explicacion: '...' } }} />
      <Decision candidato={candidato} onDecidir={() => {}} />
      <Historial candidato={candidato} decisiones={[{ id: 1, decision: 'testear', motivo_codigo: 'oportunidad', created_at: '2026-11-26', origen: 'planilla' }]} />
    </>)
    expect(html).toContain('Peso por unidad')
    expect(html).not.toContain('✓ </li>')
    expect(html).toContain('Datos extraídos con IA')
    expect(html).toContain('Courier')
    expect(html).toContain('Margen sobre precio')
    expect(html).toContain('pesimista · base · optimista')
    expect(html).toContain('¿Hay versión IPS?')
    expect(html).toContain('(planilla)')
  })

  test('el veredicto dice qué conviene, por qué y qué lo cambiaría', () => {
    const v = veredictoDe(analisis, { minSPrecio: 20 })
    expect(v.etiqueta).toBe('Descartar')
    expect(v.titulo).toBe('No conviene así: el margen queda en 10,6 %')
    expect(v.texto).toContain('Margen sobre precio 10,6% (mínimo 20%)')
    expect(v.cambiaria.some(x => x.startsWith('Vender a $'))).toBe(true)
    expect(v.cambiaria.some(x => x.startsWith('Bajar el FOB a cerca de US$'))).toBe(true)
    const sinCotizar = veredictoDe(analizarDesdeFilas({ candidato, observaciones, tc: 1500 }))
    expect(sinCotizar.titulo).toBe('Todavía faltan datos para decidir')
    expect(sinCotizar.cambiaria).toEqual([])
  })

  test('qué falta para decidir con confianza', () => {
    const items = queFalta({ candidato: { ...candidato, intervenciones: ['ENACOM'] }, cotizacion, observaciones, ncmFila: ncm, supuestos: {} })
    expect(items).toContainEqual([false, 'La cotización todavía no está verificada'])
    expect(items).toContainEqual([true, '3 comparables en ML Argentina'])
    expect(items).toContainEqual([false, 'Requiere ENACOM: sumá el costo de la homologación'])
    expect(items).toContainEqual([false, 'Cargá tu capital disponible en Criterios'])
  })

  test('la tarjeta del tablero muestra señal, margen, veredicto y lo que falta; la decidida, la decisión', () => {
    const activa = con(<TarjetaCandidato onAbrir={() => {}} c={{ id: 1, titulo: 'Mouse vertical', etapa: 'simulado', estado: 'activo', origen_ingreso: 'barrido', site_origen: 'MLB', margen: 12.34, score_total: 61, recomendacion: 2, faltan: ['derecho de importación (NCM)'], created_at: '2026-11-25' }} />)
    expect(activa).toContain('Barrido · Brasil')
    expect(activa).toContain('12,3 %')
    expect(activa).toContain('Testear')
    expect(activa).toContain('Falta: <!-- -->derecho de importación (NCM)')
    const decidida = con(<TarjetaCandidato onAbrir={() => {}} c={{ id: 2, titulo: 'Hub', etapa: 'decision', estado: 'en_espera', recomendacion: 4, created_at: '2026-11-25' }} />)
    expect(decidida).toContain('En espera')
    expect(decidida).not.toContain('Descartar')
  })

  test('una idea de fuente web muestra de qué sitio salió y, sin datos, no dice "Descartar"', () => {
    const idea = con(<TarjetaCandidato onAbrir={() => {}} c={{ id: 3, titulo: 'Auricular bluetooth', etapa: 'detectado', estado: 'activo', origen_ingreso: 'barrido', radar_origen: 'scraper', radar_ml_no_validado: true, url_origen: 'https://www.tienda.example/products/auricular', recomendacion: null, created_at: '2026-11-25' }} />)
    expect(idea).toContain('Fuente web · sin validar en ML')
    expect(idea).toContain('tienda.example')
    expect(idea).not.toContain('Descartar')
  })

  test('barridos: el programado atrasado se avisa y las corridas de fuentes web se nombran', () => {
    const ahora = Date.parse('2026-11-30T12:00:00Z')
    expect(textoProximo({ proximo_run_at: '2026-12-07T09:00:00Z', sites: ['MLB'] }, true, ahora)).toMatch(/^Próximo: /)
    expect(textoProximo({ proximo_run_at: '2026-11-23T09:00:00Z', sites: ['MLB'] }, false, ahora)).toMatch(/^Atrasado: debía correr el .*\(necesita Mercado Libre conectado\)$/)
    expect(textoProximo({ proximo_run_at: '2026-11-23T09:00:00Z', sites: ['MLB'] }, true, ahora)).not.toMatch(/Mercado Libre/)
    expect(textoProximo({}, true, ahora)).toBeNull()
    expect(mercadosDeRun({ parametros: { sites: ['MLB', 'MLM'] } })).toBe('MLB, MLM')
    expect(mercadosDeRun({ parametros: { sites: [], fuentes: [7] } })).toBe('Fuentes web')
    expect(mercadosDeRun({ parametros: {} })).toBe('—')
  })

  test('el panel y la pestaña de perfil renderizan sin datos', () => {
    expect(con(<CazadorPanel tcRates={{ oficial: 1500 }} />)).toContain('Cazador de productos')
    const perfil = con(<PerfilReglas />)
    expect(perfil).toContain('Perfil de importador')
    expect(perfil).toContain('Margen mínimo sobre precio')
    expect(perfil).toContain('Importar la planilla')
    const barridos = con(<BarridosPanel />)
    expect(barridos).toContain('Correr un barrido ahora')
    expect(barridos).toContain('Brasil')
    expect(con(<AprendizajePanel />)).toContain('Ventas reales contra simuladas')
    expect(con(<BienvenidaCazador onListo={() => {}} />)).toContain('Configurá el Cazador')
  })
})
