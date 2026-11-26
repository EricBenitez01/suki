// Prueba de humo de la interfaz: renderiza cada pieza con datos reales del motor
// (sin red ni base) para detectar errores de render.
import { describe, test, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import { ToastProvider } from '../../contexts/ToastContext.jsx'
import { analizarDesdeFilas } from '../../lib/cazador/entrada.js'
import CazadorPanel from './CazadorPanel.jsx'
import PerfilReglas from './PerfilReglas.jsx'
import BarridosPanel from './BarridosPanel.jsx'
import AprendizajePanel from './AprendizajePanel.jsx'
import BienvenidaCazador from './BienvenidaCazador.jsx'
import { Ficha, Cotizacion, Mercado, Analisis, EvaluacionIA, Decision } from './CandidatoDetalle.jsx'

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
      <Decision candidato={candidato} decisiones={[{ id: 1, decision: 'testear', motivo_codigo: 'oportunidad', created_at: '2026-11-26', origen: 'planilla' }]} onDecidir={() => {}} />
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
