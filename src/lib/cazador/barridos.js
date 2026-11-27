// Calendario y sitios de los barridos (compartido entre la app y el worker)

export const SITIOS = [
  { id: 'MLB', nombre: 'Brasil' },
  { id: 'MLM', nombre: 'México' },
  { id: 'MLC', nombre: 'Chile' },
  { id: 'MCO', nombre: 'Colombia' },
  { id: 'MLU', nombre: 'Uruguay' },
  { id: 'MLA', nombre: 'Argentina' },
]

export const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']

// Categorías sugeridas (IDs de ML Argentina; se traducen a cada país)
export const NOMBRES_CATEGORIAS = {
  MLA1648: 'Computación', MLA1051: 'Celulares y Teléfonos', MLA1000: 'Electrónica, Audio y Video', MLA1039: 'Cámaras y Accesorios',
  MLA1144: 'Consolas y Videojuegos', MLA5725: 'Accesorios para Vehículos', MLA1384: 'Bebés',
}

export function categoriaEnSitio(categoriaMla, site) {
  return String(categoriaMla).replace(/^[A-Z]{3}/, site)
}

// Próxima ejecución: el día de la semana configurado, a las 6 de Argentina (9 UTC)
export function proximaEjecucion(barrido, desde = new Date()) {
  if (barrido.frecuencia === 'manual') return null
  if (barrido.frecuencia === 'diaria') return new Date(desde.getTime() + 24 * 3600 * 1000)
  const d = new Date(desde)
  d.setUTCHours(9, 0, 0, 0)
  const dia = barrido.dia_semana ?? 1
  let delta = (dia - d.getUTCDay() + 7) % 7
  if (delta === 0 && d <= desde) delta = 7
  return new Date(d.getTime() + delta * 24 * 3600 * 1000)
}
