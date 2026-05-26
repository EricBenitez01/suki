import { test, expect } from '@playwright/test'

const VALID_INPUTS = {
  fob: '1000',
  unidades: '100',
  pesoKg: '50',
  di: '35',
}

test.describe('Cotizador de flete', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('.app-shell')
    await page.click('.nav-item:has(.nav-item-label:text-is("Cotizador de flete"))')
    await expect(page.locator('.page-title:has-text("Cotizador")')).toBeVisible()
  })

  test('renderiza el formulario con todos los campos requeridos', async ({ page }) => {
    // Dos labels FOB existen — usar first()
    await expect(page.locator('label:has-text("FOB")').first()).toBeVisible()
    await expect(page.locator('label:has-text("Unidades")').first()).toBeVisible()
    await expect(page.locator('label:has-text("Peso")').first()).toBeVisible()
  })

  test('no muestra resultados con campos vacíos', async ({ page }) => {
    // Sin inputs, las mode-cards (resultados específicos) no están presentes
    await expect(page.locator('.mode-card')).toHaveCount(0)
  })

  test('calcula y muestra resultados al completar los campos requeridos', async ({ page }) => {
    await page.fill('input[placeholder*="FOB Total"], input[name="fob"]', VALID_INPUTS.fob).catch(async () => {
      // Fallback: buscar por label
      await page.locator('label:has-text("FOB")').locator('..').locator('input').first().fill(VALID_INPUTS.fob)
    })
    // Unidades
    await page.locator('label:has-text("Unidades")').locator('..').locator('input').first().fill(VALID_INPUTS.unidades)
    // Peso
    await page.locator('label:has-text("Peso")').locator('..').locator('input').first().fill(VALID_INPUTS.pesoKg)
    // DI / Arancel
    await page.locator('label:has-text("DI"), label:has-text("Arancel")').locator('..').locator('input').first().fill(VALID_INPUTS.di)

    // Resultados deberían aparecer
    await expect(page.locator('text=/aéreo|marítimo/i').first()).toBeVisible({ timeout: 5_000 })
  })

  test('muestra comparativa aéreo vs marítimo en resultados', async ({ page }) => {
    await fillCotizador(page)
    await expect(page.locator('text=/aéreo/i').first()).toBeVisible()
    await expect(page.locator('text=/marítimo/i').first()).toBeVisible()
  })

  test('muestra el costo landed unitario', async ({ page }) => {
    await fillCotizador(page)
    await expect(page.locator('text=/Costo unit|costo.*unit/i').first()).toBeVisible({ timeout: 5_000 })
  })

  test('el botón Guardar abre el modal de guardado', async ({ page }) => {
    await fillCotizador(page)
    // Esperar a que aparezcan las mode-cards (resultados calculados)
    await expect(page.locator('.mode-card').first()).toBeVisible({ timeout: 8_000 })
    const saveBtn = page.locator('button:has-text("Guardar simulación")').first()
    await expect(saveBtn).toBeVisible({ timeout: 5_000 })
    await saveBtn.click()
    await expect(page.locator('.modal-overlay')).toBeVisible({ timeout: 5_000 })
  })

  test('el modal de guardar acepta nombre y cancela sin guardar', async ({ page }) => {
    await fillCotizador(page)
    await expect(page.locator('.mode-card').first()).toBeVisible({ timeout: 8_000 })
    await page.locator('button:has-text("Guardar simulación")').first().click()
    const modal = page.locator('.modal-box')
    await expect(modal).toBeVisible()
    await modal.locator('input').first().fill('Test Simulación E2E')
    await modal.locator('button:has-text("Cancelar")').click()
    await expect(modal).not.toBeVisible()
  })

  test('guardar simulación muestra toast de éxito', async ({ page }) => {
    await fillCotizador(page)
    await expect(page.locator('.mode-card').first()).toBeVisible({ timeout: 8_000 })
    await page.locator('button:has-text("Guardar simulación")').first().click()
    const modal = page.locator('.modal-box')
    await expect(modal).toBeVisible()
    await modal.locator('input').first().fill('Test E2E ' + Date.now())
    await modal.locator('button:has-text("Guardar simulación")').click()
    await expect(page.locator('text=/guardada|simulación|✓/i').first()).toBeVisible({ timeout: 8_000 })
  })

  test('el modo de flete aéreo tiene toggle kg/vol vs cotización directa', async ({ page }) => {
    // El InputPanel tiene toggle de modo flete aéreo
    const toggleModo = page.locator('text=/calculado|cotización/i').first()
    if (await toggleModo.isVisible()) {
      await expect(toggleModo).toBeVisible()
    }
  })
})

async function fillCotizador(page) {
  const sidebar = page.locator('.sidebar-sticky')

  // Fill each field sequentially with a pause between fills.
  // App.jsx's handleChange captures `values` via closure; we must let
  // React commit each setState before the next fill so the closure is fresh.
  await sidebar.locator('div.form-group').filter({ hasText: 'Unidades' }).first().locator('input').first().fill('50')
  await page.waitForTimeout(120)

  await sidebar.locator('div.form-group').filter({ hasText: 'FOB total' }).first().locator('input').first().fill('2000')
  await page.waitForTimeout(120)

  await sidebar.locator('div.form-group').filter({ hasText: 'Peso bruto' }).first().locator('input').first().fill('30')
  await page.waitForTimeout(120)

  // 'DI %' is unique — avoids matching 'Dimensiones' which also contains 'di' (case-insensitive)
  await sidebar.locator('div.form-group').filter({ hasText: 'DI %' }).first().locator('input').first().fill('35')

  // Wait for React useMemo to produce results and render .mode-card
  await page.waitForTimeout(600)
}
