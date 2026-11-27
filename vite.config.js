import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // En local, /api lo sirve scripts/dev-api.mjs (en Vercel son funciones)
  server: { proxy: { '/api': 'http://localhost:3001' } },
  test: {
    globals: true,
    environment: 'node',
    // tests/e2e son specs de Playwright (npm run test:e2e), no de Vitest
    include: ['src/**/*.test.{js,jsx}', 'server/**/*.test.js', 'supabase/tests/**/*.test.js'],
  },
})
