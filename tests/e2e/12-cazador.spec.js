import { test, expect } from '@playwright/test'

// Flujo del Cazador con el usuario de prueba (.env.test) contra su base real.
// Lo que necesita servidor (ML, IA) se simula con page.route: no se gasta IA ni se llama a ML.
// Cada candidato que se crea lleva la marca [e2e] y se borra al terminar.

// Capa de datos de la app (la sirve Vite): crea y borra filas con la sesión del usuario logueado
const DB = '/src/lib/cazador/db.js'

async function abrirCazador(page) {
  await page.goto('/')
  await page.waitForSelector('.app-shell')
  // Con perfil cargado no aparece la bienvenida (se prueba aparte, en los tests de componentes)
  await page.evaluate(async ruta => {
    const d = await import(ruta)
    if (!(await d.cargarPerfil())) await d.guardarPerfil({ contenido_md: 'Perfil de prueba e2e', supuestos: {} })
  }, DB)
  await page.click('.nav-item:has(.nav-item-label:text-is("Cazador de productos"))')
  await expect(page.locator('button', { hasText: '+ Nuevo candidato' })).toBeVisible()
}

test.describe('Cazador de productos', () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(async ruta => {
      const d = await import(ruta)
      for (const c of await d.listarCandidatos()) if (c.titulo.startsWith('[e2e]')) await d.borrarCandidato(c.id)
    }, DB).catch(() => {})
  })

  test('si el servidor rechaza el alta, el modal muestra el motivo', async ({ page }) => {
    await page.route('**/api/cazador/ingresar', r => r.fulfill({
      status: 402, json: { error: 'Tu plan no incluye el Cazador de productos', code: 'plan_sin_cazador' },
    }))
    await abrirCazador(page)
    await page.click('button:has-text("+ Nuevo candidato")')
    await page.click('.modal-box .cz-tab:has-text("Solo el nombre")')
    await page.locator('.modal-box input.form-input').fill('[e2e] Producto rechazado')
    await page.click('.modal-box button:has-text("Crear candidato")')
    await expect(page.locator('.modal-box .cz-error')).toContainText('plan no incluye')
  })

  test('de la idea a la decisión: ficha, mercado, cotización, análisis y decisión', async ({ page }) => {
    // El alta por nombre pasa por el servidor: se simula creando la fila con la sesión del usuario
    await page.route('**/api/cazador/ingresar', async route => {
      const { titulo } = route.request().postDataJSON()
      const candidato = await page.evaluate(async ([ruta, t]) => (await import(ruta)).crearCandidato({ titulo: t }), [DB, titulo])
      await route.fulfill({ json: { candidato, avisos: [] } })
    })
    await abrirCazador(page)
    await page.click('button:has-text("+ Nuevo candidato")')
    await page.click('.modal-box .cz-tab:has-text("Solo el nombre")')
    await page.locator('.modal-box input.form-input').fill(`[e2e] Auriculares TWS ${Date.now()}`)
    await page.click('.modal-box button:has-text("Crear candidato")')

    const detalle = page.locator('.cz-detalle')
    await expect(detalle).toBeVisible()
    const seccion = titulo => detalle.locator('.card').filter({ has: page.locator('.card-header', { hasText: titulo }) })
    const campo = (sec, etiqueta) => sec.locator('.form-group')
      .filter({ has: page.locator('.form-label', { hasText: etiqueta }) }).locator('input, select').first()
    const etapa = detalle.locator('.cz-detalle-head select')
    await expect(etapa).toHaveValue('detectado')

    await test.step('ficha', async () => {
      const ficha = seccion('Ficha')
      await campo(ficha, 'Peso por unidad').fill('0.25')
      await ficha.locator('button:has-text("Guardar ficha")').click()
    })

    await test.step('mercado: comparable y demanda → Enriquecido', async () => {
      const mercado = seccion('Mercado en Argentina')
      await campo(mercado, 'Precio comparable').fill('45000')
      await campo(mercado, 'Vendidos').fill('500')
      await mercado.locator('button:has-text("+ Comparable")').click()
      await expect(mercado.locator('td.cz-num').first()).toContainText(/45\.000/)
      await campo(mercado, 'Ventas del mercado').fill('3000')
      await mercado.locator('button:has-text("+ Dato de demanda")').click()
      await expect(mercado).toContainText('3.000 ventas en 30 días')
      await expect(etapa).toHaveValue('enriquecido')
    })

    await test.step('cotización del proveedor → Origen y FOB', async () => {
      const origen = seccion('Origen y FOB')
      await campo(origen, 'Proveedor').fill('Proveedor e2e')
      const escalon = origen.locator('.cz-escalones tbody tr').first().locator('input')
      await escalon.nth(0).fill('100')
      await escalon.nth(2).fill('6.5')
      await campo(origen, 'Peso unidad').fill('0.25')
      await campo(origen, 'Medidas unidad').fill('12 x 9 x 5')
      await campo(origen, 'Medidas unidad').blur()
      await campo(origen, 'Unidades por caja').fill('50')
      await campo(origen, 'Peso caja').fill('13.5')
      await campo(origen, 'Medidas caja').fill('50 x 40 x 30')
      await campo(origen, 'Medidas caja').blur()
      await origen.getByLabel('Verifiqué estos datos').check()
      await origen.locator('button:has-text("Guardar cotización")').click()
      await expect(etapa).toHaveValue('origen')
    })

    await test.step('análisis sin NCM: dice qué falta, mide lo que puede y no recomienda traer', async () => {
      const analisis = seccion('Cotizado y simulado')
      await expect(analisis).toContainText('Falta: derecho de importación (NCM)')
      await expect(analisis).toContainText(/p50 de 1 publicaci/)
      await expect(analisis).toContainText('veces el FOB')
      await expect(analisis).toContainText('Pesa 0,25 kg')
      await analisis.locator('button:has-text("Guardar simulación")').click()
      await expect(detalle.locator('.cz-detalle-head')).not.toContainText('1. Traer')
    })

    await test.step('decisión con motivo → queda en el historial', async () => {
      const decision = seccion('Decisión')
      await decision.locator('button:has-text("3. En espera")').click()
      await campo(decision, 'Motivo').selectOption('intervencion')
      await campo(decision, 'Detalle').fill('e2e: falta cotizar ENACOM')
      await decision.locator('button:has-text("Confirmar")').click()
      await expect(decision).toContainText('e2e: falta cotizar ENACOM')
      await expect(etapa).toHaveValue('decision')
      await expect(detalle.locator('.cz-detalle-head')).toContainText('en espera')
    })
  })

  test('las pestañas cargan', async ({ page }) => {
    await abrirCazador(page)
    const pestaña = nombre => page.click(`.cz-tab:text-is("${nombre}")`)
    await pestaña('Barridos')
    await expect(page.locator('.card-header', { hasText: 'Correr un barrido ahora' })).toBeVisible()
    await pestaña('Aprendizaje')
    await expect(page.locator('.card-header', { hasText: 'Ventas reales contra simuladas' })).toBeVisible()
    await pestaña('Perfil y reglas')
    await expect(page.locator('.card-header', { hasText: 'Perfil de importador' })).toBeVisible()
    await pestaña('Tabla')
    await expect(page.locator('main')).toBeVisible()
  })
})
