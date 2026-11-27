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
  await expect(page.locator('.cz-encabezado button', { hasText: 'Nuevo candidato' })).toBeVisible()
}

async function nuevoPorNombre(page, titulo) {
  await page.locator('.cz-encabezado button', { hasText: 'Nuevo candidato' }).click()
  await page.click('.modal-box .cz-tab:has-text("Solo el nombre")')
  await page.locator('.modal-box input.form-input').fill(titulo)
  await page.click('.modal-box button:has-text("Crear candidato")')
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
    await nuevoPorNombre(page, '[e2e] Producto rechazado')
    await expect(page.locator('.modal-box .cz-error')).toContainText('plan no incluye')
  })

  test('de la idea a la decisión: veredicto arriba, datos en pestañas que se guardan solos', async ({ page }) => {
    // El alta por nombre pasa por el servidor: se simula creando la fila con la sesión del usuario
    await page.route('**/api/cazador/ingresar', async route => {
      const { titulo } = route.request().postDataJSON()
      const candidato = await page.evaluate(async ([ruta, t]) => (await import(ruta)).crearCandidato({ titulo: t }), [DB, titulo])
      await route.fulfill({ json: { candidato, avisos: [] } })
    })
    await abrirCazador(page)
    const titulo = `[e2e] Auriculares TWS ${Date.now()}`
    await nuevoPorNombre(page, titulo)

    const detalle = page.locator('.cz-detalle')
    await expect(detalle).toBeVisible()
    const pestaña = nombre => detalle.locator('.cz-pestanas .cz-tab', { hasText: nombre }).click()
    const seccion = nombre => detalle.locator('.card').filter({ has: page.locator('.card-header', { hasText: nombre }) })
    const campo = (sec, etiqueta) => sec.locator('.form-group')
      .filter({ has: page.locator('.form-label', { hasText: etiqueta }) }).locator('input, select').first()
    const etapa = detalle.locator('.cz-detalle-head select')
    const veredicto = detalle.locator('.cz-veredicto-panel')

    // El panel arranca con el veredicto y dice qué falta
    await expect(etapa).toHaveValue('detectado')
    await expect(veredicto).toContainText('Todavía faltan datos para decidir')
    await expect(detalle.locator('.cz-checklist').first()).toContainText('Falta la cotización del proveedor')

    await test.step('ficha: se guarda sola', async () => {
      await pestaña('Ficha')
      const ficha = seccion('Ficha')
      await campo(ficha, 'Peso por unidad').fill('0.25')
      await expect(ficha.locator('.cz-guardado')).toHaveText('Guardado')
    })

    await test.step('mercado: comparable y demanda → con datos de mercado', async () => {
      await pestaña('Mercado')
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

    await test.step('cotización del proveedor: se guarda sola, una sola vez → con proveedor', async () => {
      await pestaña('Cotización')
      const cot = seccion('Cotización del proveedor')
      await campo(cot, 'Proveedor').fill('Proveedor e2e')
      const escalon = cot.locator('.cz-escalones tbody tr').first().locator('input')
      await escalon.nth(0).fill('100')
      await escalon.nth(2).fill('6.5')
      await campo(cot, 'Peso unidad').fill('0.25')
      await campo(cot, 'Medidas unidad').fill('12 x 9 x 5')
      await campo(cot, 'Medidas unidad').blur()
      await campo(cot, 'Unidades por caja').fill('50')
      await campo(cot, 'Peso caja').fill('13.5')
      await campo(cot, 'Medidas caja').fill('50 x 40 x 30')
      await campo(cot, 'Medidas caja').blur()
      await cot.getByLabel('Verifiqué estos datos').check()
      await expect(cot.locator('.cz-guardado')).toHaveText('Guardado')
      await expect(etapa).toHaveValue('origen')
      const cotizaciones = await page.evaluate(async ([ruta, t]) => {
        const d = await import(ruta)
        const c = (await d.listarCandidatos()).find(x => x.titulo === t)
        return (await d.cargarCandidato(c.id)).cotizaciones.length
      }, [DB, titulo])
      expect(cotizaciones).toBe(1)
    })

    await test.step('sin NCM: el veredicto dice qué falta, el cálculo mide lo que puede y no recomienda traer', async () => {
      await expect(veredicto).toContainText('derecho de importación (NCM)')
      await expect(veredicto.locator('.cz-veredicto')).not.toHaveText('Traer')
      await pestaña('Cálculo')
      const calculo = seccion('Cálculo completo')
      await expect(calculo).toContainText(/p50 de 1 publicaci/)
      await expect(calculo).toContainText('veces el FOB')
      await expect(calculo).toContainText('Pesa 0,25 kg')
    })

    await test.step('decidir desde el veredicto → queda en el historial', async () => {
      await veredicto.locator('button', { hasText: 'Decidir' }).click()
      await veredicto.locator('.cz-decision button', { hasText: 'Esperar' }).click()
      await campo(veredicto, 'Motivo').selectOption('intervencion')
      await campo(veredicto, 'Detalle').fill('e2e: falta cotizar ENACOM')
      await veredicto.locator('button', { hasText: 'Confirmar' }).click()
      await expect(veredicto).toContainText('Decidiste')
      await expect(etapa).toHaveValue('decision')
      await pestaña('Historial')
      await expect(seccion('Historial')).toContainText('e2e: falta cotizar ENACOM')
    })
  })

  test('el panel del candidato se cierra con un clic', async ({ page }) => {
    await abrirCazador(page)
    await page.evaluate(async ruta => (await import(ruta)).crearCandidato({ titulo: '[e2e] Cerrar panel' }), DB)
    await page.reload()
    await page.waitForSelector('.app-shell')
    await page.click('.nav-item:has(.nav-item-label:text-is("Cazador de productos"))')
    await page.click('.cz-card:has-text("[e2e] Cerrar panel")')
    await expect(page.locator('.cz-detalle .cz-titulo-input')).toBeInViewport()
    await page.click('.cz-detalle-head button[aria-label="Cerrar"]')
    await expect(page.locator('.cz-detalle')).toHaveCount(0)
  })

  test('las pestañas cargan', async ({ page }) => {
    await abrirCazador(page)
    const pestaña = nombre => page.click(`.cz-toolbar .cz-tab:text-is("${nombre}")`)
    await pestaña('Barridos')
    await expect(page.locator('.card-header', { hasText: 'Correr un barrido ahora' })).toBeVisible()
    await pestaña('Aprendizaje')
    await expect(page.locator('.card-header', { hasText: 'Ventas reales contra simuladas' })).toBeVisible()
    await pestaña('Criterios')
    await expect(page.locator('.card-header', { hasText: 'Perfil de importador' })).toBeVisible()
    await pestaña('Tabla')
    await expect(page.locator('main')).toBeVisible()
  })
})
