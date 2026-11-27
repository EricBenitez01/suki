import { useEffect, useRef, useState } from 'react'

// Guardado automático: guarda un rato después del último cambio y de a un guardado por vez
// (si llega un cambio mientras guarda, vuelve a guardar al terminar con lo último).
// Si el panel se cierra con cambios pendientes, los guarda igual.
// Devuelve { estado, programar, ocupado }: estado es listo | pendiente | guardando | guardado | error.
export function useAutoguardado(guardar, { demora = 900, onError } = {}) {
  const [estado, setEstado] = useState('listo')
  const guardarRef = useRef(guardar)
  guardarRef.current = guardar
  const ultimo = useRef(null)
  const timer = useRef(null)
  const enCurso = useRef(false)
  const otraVez = useRef(false)
  const montado = useRef(true)

  const correr = async () => {
    timer.current = null
    if (enCurso.current) { otraVez.current = true; return }
    enCurso.current = true
    if (montado.current) setEstado('guardando')
    try {
      await guardarRef.current(ultimo.current)
      if (montado.current) setEstado('guardado')
    } catch (err) {
      if (montado.current) setEstado('error')
      onError?.(err)
    } finally {
      enCurso.current = false
      if (otraVez.current) { otraVez.current = false; correr() }
    }
  }

  const programar = valor => {
    ultimo.current = valor
    setEstado('pendiente')
    clearTimeout(timer.current)
    timer.current = setTimeout(correr, demora)
  }

  // En modo estricto React monta, desmonta y vuelve a montar: por eso se marca montado en cada montaje
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
      if (timer.current) { clearTimeout(timer.current); correr() }
    }
  }, [])

  return { estado, programar, ocupado: estado === 'pendiente' || estado === 'guardando' }
}

const TEXTOS = { pendiente: 'Cambios sin guardar…', guardando: 'Guardando…', guardado: 'Guardado', error: 'No se pudo guardar' }
export function EstadoGuardado({ estado }) {
  if (!TEXTOS[estado]) return null
  return <span className={`cz-guardado ${estado}`} aria-live="polite">{TEXTOS[estado]}</span>
}
