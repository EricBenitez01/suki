// Límites del Cazador por plan. Valores iniciales a definir con el negocio (ver BLOQUEOS).
// null = sin límite. El servidor los aplica; la app solo los muestra.

export const LIMITES_PLAN = {
  starter: { cazador: false },
  pro: { cazador: true, evaluacionesMes: 20, extraccionesMes: 60, barridos: 1, topeIaUsd: 5 },
  cazador: { cazador: true, evaluacionesMes: 300, extraccionesMes: 1000, barridos: 10, topeIaUsd: 50 },
}

export const NOMBRES_PLAN = { starter: 'Starter', pro: 'Pro', cazador: 'Cazador' }

export function limitesDe(plan) {
  return LIMITES_PLAN[plan] || LIMITES_PLAN.starter
}

// El tope de IA efectivo es el menor entre el del perfil y el del plan
export function topeIaEfectivo(plan, topePerfil) {
  const t = limitesDe(plan).topeIaUsd
  if (t == null) return topePerfil ?? null
  return topePerfil == null ? t : Math.min(t, topePerfil)
}
