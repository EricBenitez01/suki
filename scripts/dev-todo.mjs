// Levanta la API local y Vite juntos: npm run dev:todo
import { spawn } from 'node:child_process'

const procesos = [
  spawn(process.execPath, ['scripts/dev-api.mjs'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
]
const cerrar = () => { for (const p of procesos) p.kill(); process.exit() }
process.on('SIGINT', cerrar)
process.on('SIGTERM', cerrar)
for (const p of procesos) p.on('exit', cerrar)
