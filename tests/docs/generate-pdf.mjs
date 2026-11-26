import { chromium } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const htmlPath = path.join(__dirname, 'flujos-testing.html')
const pdfPath  = path.join(__dirname, 'flujos-testing.pdf')

const browser = await chromium.launch()
const page    = await browser.newPage()

await page.goto(`file:///${htmlPath.replace(/\\/g, '/')}`)
await page.waitForLoadState('networkidle')

await page.pdf({
  path: pdfPath,
  format: 'A4',
  printBackground: true,
  margin: { top: '0', right: '0', bottom: '0', left: '0' },
})

await browser.close()
console.log(`PDF generado: ${pdfPath}`)
