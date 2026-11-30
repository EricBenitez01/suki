# Cazador de productos — implementación

Complementa a [PLAN.md](PLAN.md). Describe lo que está construido, cómo se configura y cómo se prueba.

## Mapa del código

| Capa | Dónde | Qué hace |
|---|---|---|
| Motor (puro, compartido) | `src/lib/pricing-ml.js` | `margenML` (fórmula de la planilla de pricing), `precioObjetivo` |
| | `src/lib/cazador/costos.js` | Costeo courier/marítimo con `calcularComparativa`, separando costo neto (créditos fiscales) y desembolso |
| | `src/lib/cazador/precios.js`, `demanda.js` | Distribución de precios de comparables; ventas por mes en rango con confianza y fuentes |
| | `src/lib/cazador/simulacion.js` | Capital, meses para vender, ROI, equilibrio, sensibilidad al TC |
| | `src/lib/cazador/reglas.js`, `puntaje.js` | Reglas duras (excluir/marcar) y puntaje ponderado explicado |
| | `src/lib/cazador/pipeline.js`, `entrada.js` | Pipeline completo; conversión desde filas de la base |
| | `src/lib/cazador/aprendizaje.js` | Real contra simulado, recalibración de cuota y pesos, informes |
| | `src/lib/cazador/importar.js` | Importador CSV de la planilla de búsqueda |
| | `src/lib/cazador/planes.js` | Límites por plan |
| Servidor | `server/http.js`, `cifrado.js`, `supabase.js` | Errores, cookies, AES-256-GCM, validación del JWT |
| | `server/meli.js` | Cliente de ML con tokens cifrados por org, lista blanca de rutas y renovación |
| | `server/cazador/*` | IA (extracción y evaluación), enriquecimiento con ML, barridos, datos |
| | `server/handlers/*` | Handlers testeables de `/api` |
| API (Vercel) | `api/meli-proxy.js`, `api/meli-cuenta.js`, `api/meli-callback.js` | ML con la sesión de Supabase |
| | `api/cazador/[accion].js` | `ingresar`, `extraer`, `enriquecer`, `evaluar`, `estado-ia`, `barrido-correr`, `seguimiento`, `tick` |
| Interfaz | `src/components/cazador/*` | Tablero, tabla, ficha, barridos, aprendizaje, perfil y reglas, bienvenida |
| Base | `supabase/migrations/2026112[6-9]_*.sql`, `20261130_*.sql` | Seguridad, tokens, modelo del Cazador, barridos, aprendizaje, planes |
| Cron | `supabase/cron/cazador-tick.sql.example` | `pg_cron` + `pg_net` cada 5 minutos contra `/api/cazador/tick` |

## Variables de entorno (Vercel)

| Variable | Para qué |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Ya existentes; el servidor también las usa |
| `SUPABASE_SERVICE_ROLE_KEY` | Tablas del servidor (tokens, IA, cola). Nunca en el cliente |
| `MELI_CLIENT_ID`, `MELI_CLIENT_SECRET` | Ya existentes (OAuth de ML) |
| `MELI_TOKEN_KEY` | Clave de 32 bytes en base64 para cifrar los tokens de ML |
| `ANTHROPIC_API_KEY` | Extracción (Claude Haiku 4.5) y evaluación (Claude Opus 5 por defecto) |
| `CAZADOR_CRON_SECRET` | Secreto del header `x-cazador-cron` que manda el cron |
| `APP_URL`, `MELI_REDIRECT_URI` | Opcionales: por defecto `https://suki-kyrax.vercel.app` |

`node scripts/configurar.mjs --todo` pide las dos claves, las valida, genera `MELI_TOKEN_KEY` y `CAZADOR_CRON_SECRET`, carga todo en Vercel, publica en producción, programa el cron y verifica la API. Si alguna clave no sirve, no toca producción.

## Seguridad

- Todo dato con `org_id` y RLS. Lo que escribe la app pasa por RLS con el JWT del usuario; lo que escribe el servidor usa la service role filtrando siempre por la org del usuario autenticado.
- Historial de solo agregar: decisiones, observaciones, reglas y perfil (versionados).
- Evaluaciones de IA, costos, cola y tokens: solo el servidor.
- Tokens de ML cifrados (`meli_connections`), OAuth con `state` en cookie y tokens en cookie HttpOnly cifrada hasta que la app logueada los reclama.
- Proxy de ML con lista blanca de rutas por método y validación de host.
- El plan del perfil solo se cambia desde el servidor; el Cazador exige un plan que lo incluya.

## IA y costos

- Extracción: `claude-haiku-4-5`, salida JSON con esquema; las intervenciones (ENACOM, Seguridad Eléctrica, INAL, juguetes) se deducen en código, no las decide la IA.
- Evaluación: modelo del perfil (por defecto `claude-opus-5`), pensamiento adaptativo, `fallbacks: "default"`, perfil y reglas en caché y caché por hash de la entrada.
- Investigación web antes de evaluar (se apaga en el perfil): `claude-sonnet-5` con la búsqueda web de la API de Claude (`web_search_20260209`, hasta 3 búsquedas, US$10 cada 1.000). Busca regulación, reseñas y tendencias; los dominios de Mercado Libre y Mercado Pago están bloqueados (ML solo por su API oficial). El resumen y sus fuentes se guardan con la evaluación. Si la búsqueda falla o está deshabilitada en la cuenta de Anthropic, se evalúa sin ella. Es una llamada aparte porque las citas de la búsqueda no conviven con la salida JSON.
- Tope mensual: el menor entre el perfil y el plan. Cada llamada queda en `cazador_costos_ia`.

## Descubrimiento (barridos)

- Por cada país y categoría: los 20 más vendidos (`/highlights`), las búsquedas en tendencia (`/trends`) y lo mismo en las 12 subcategorías más grandes (`/categories/{id}`). Tope de 300 fichas por corrida.
- Argentina como fuente: para un producto de catálogo de MLA se mide la competencia del mismo producto (`/products/{id}/items`), y su precio no cuenta como precio de origen.
- Radar web (se apaga en el perfil, requiere `ANTHROPIC_API_KEY`): `claude-sonnet-5` hace hasta 5 búsquedas web (Mercado Libre bloqueado) y `claude-haiku-4-5` convierte el resultado en hasta 12 ideas con sus fuentes. Cada idea se busca en el catálogo de MLA: si está, se analiza con su competencia; si no, entra como idea a revisar (`ref_origen = web:<slug>`, sin repetir entre semanas). Unos US$0,15 por corrida.
- Cada candidato muestra en "Mercado" por qué apareció: puesto en los más vendidos, búsqueda en tendencia o el motivo del radar con sus links.
- Fuentes web (se apaga en el perfil): scraper propio de tiendas y proveedores que carga la org. Lee datos estructurados o una receta de selectores sin IA; Claude Haiku 4.5 solo escribe la receta de cada sitio y agrupa lo encontrado en ideas, que siguen el camino del radar. Respeta robots.txt, una página cada 2 s por sitio. Ver [SCRAPER.md](SCRAPER.md).
- Botón "Enviar al Cazador": marcador del navegador que abre la app con la página del proveedor en el fragmento de la URL (`#…`, no viaja a ningún servidor) y la carga de cotización ya completa. Ver `src/lib/cazador/marcador.js`.

## Tests

```bash
npm test
```

Los tests de base (RLS y migraciones) necesitan un Postgres donde se puedan crear bases:

```bash
PG_TEST_URL=postgres://postgres@localhost:54329/postgres npx vitest run
```

El test de la fórmula de margen contra filas reales lee `docs/privado.local/fixtures/planilla-pricing.json` (fuera de git); sin ese archivo se saltea.

Sonda de la API de ML (solo lectura): `ML_TOKEN=... node scripts/cazador/sonda-ml.mjs`.
