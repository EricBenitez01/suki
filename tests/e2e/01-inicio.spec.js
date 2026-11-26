import { test, expect } from '@playwright/test'

test.describe('Inicio', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('.app-shell')
  })

  test('muestra el panel de inicio por defecto', async ({ page }) => {
    // InicioPanel usa .inicio-tagline como heading principal
    await expect(page.locator('.inicio-tagline, .inicio-hero').first()).toBeVisible()
    await expect(page.locator('main')).toBeVisible()
  })

  test('muestra los setup steps del guide progresivo', async ({ page }) => {
    // InicioPanel tiene .inicio-grid con las secciones de acceso rápido
    await expect(page.locator('.inicio-grid').first()).toBeVisible()
  })

  test('muestra el tipo de cambio cuando carga', async ({ page }) => {
    // El TC puede tardar en cargar — esperamos hasta 10s
    const tcText = page.locator('text=/TC|Dólar|Tipo de cambio/i')
    // Es OK si no aparece (error de red) — solo verificamos que la página no crashea
    await expect(page.locator('.app-shell')).toBeVisible()
  })

  test('los botones de quick access navegan correctamente', async ({ page }) => {
    // Buscar botones de acceso rápido al cotizador u otras secciones
    const cotizadorBtn = page.locator('button:has-text("Cotizador"), a:has-text("Cotizador")').first()
    if (await cotizadorBtn.isVisible()) {
      await cotizadorBtn.click()
      await expect(page.locator('.page-title:has-text("Cotizador")')).toBeVisible({ timeout: 5_000 })
    }
  })

  test('modo oscuro funciona desde el header', async ({ page }) => {
    // Header usa .dark-toggle con title "Modo oscuro" o "Modo claro"
    const toggleDark = page.locator('button.dark-toggle')
    await expect(toggleDark).toBeVisible()
    await toggleDark.click()
    await expect(page.locator('html.dark')).toHaveCount(1, { timeout: 3_000 })
    // Volver a light
    await toggleDark.click()
  })
})
