# Cazador — scraper de fuentes web

Complementa a [PLAN.md](PLAN.md) e [IMPLEMENTACION.md](IMPLEMENTACION.md). Suma una fuente de descubrimiento propia a los barridos: tiendas, mayoristas y proveedores que la org elige seguir.

## Idea

Scraping tradicional para el volumen y la IA solo donde agrega valor:

| Paso | Cómo | IA |
|---|---|---|
| Listar productos | URLs de inicio (categorías, novedades) + sitemap del sitio, los más nuevos primero | No |
| Leer cada ficha | 1) Datos estructurados que publica la tienda (schema.org `Product` en JSON-LD o microdata, OpenGraph) | No |
| | 2) Receta de selectores CSS del sitio, guardada por plantilla de URL | No |
| | 3) Si no hay receta (o se rompió porque el sitio cambió), Claude Haiku 4.5 la escribe mirando una ficha | Una vez por plantilla |
| Refinar | Agrupa lo encontrado en ideas de producto del rubro del perfil y descarta lo que no encaja | Claude Haiku 4.5, de a 40 fichas |
| Validar | Cada idea sigue el camino del radar: catálogo de ML Argentina por su API oficial, competencia, reglas sin IA | No |

Costo esperado: centavos por barrido. Pasarle cada página a un modelo costaría cientos de veces más.

## Código

| Archivo | Qué hace |
|---|---|
| `server/cazador/scraper/descarga.js` | Descarga cortés: User-Agent propio, robots.txt (RFC 9309) en cada redirección, tope de tiempo y tamaño, bloqueo de hosts privados (SSRF) y de Mercado Libre |
| `server/cazador/scraper/estructurado.js` | Producto desde JSON-LD, microdata u OpenGraph; links de un `ItemList` |
| `server/cazador/scraper/receta.js` | Plantilla de URL, HTML reducido para la IA, aplicar una receta, links de fichas y página siguiente |
| `server/cazador/scraper/sitemap.js` | Sitemaps e índices de sitemaps |
| `server/cazador/scraper/precio.js` | "US$ 1.234,56", "R$ 99,90", "$12.99"… → número y moneda |
| `server/cazador/scraper/procesos.js` | Trabajos `fuente`, `lista`, `pagina` y `refinar` dentro de la cola de barridos |
| `server/cazador/ia.js` | `generarReceta` y `refinarHallazgos` (prompts en `prompts.js`) |
| `src/components/cazador/FuentesWebPanel.jsx` | Alta y edición de fuentes, últimas fichas leídas |
| `supabase/migrations/20261203_cazador_scraper.sql` | `cazador_fuentes`, `cazador_recetas`, `cazador_hallazgos` |
| `server/scraper.test.js` | Tests con un sitio simulado (incluye robots.txt, redirección a la red interna y 403) |

## Reglas que el código hace cumplir

- **Términos de uso:** una fuente solo corre si la org marcó que revisó los términos del sitio (`acepto_terminos`).
- **robots.txt:** las URLs que no permite se descartan antes de encolarse; si el robots.txt da 5xx, el sitio no se rastrea.
- **Velocidad:** como mucho una página cada 2 segundos por sitio, o lo que pida su `Crawl-delay` (tope de 60 s).
- **Sin evasión:** no se rota IP, no se imita un navegador, no se resuelven CAPTCHAs. Un 403, 429 o 503 se registra y la página no se reintenta.
- **Mercado Libre y Mercado Pago:** bloqueados. ML se consulta solo por su API oficial, igual que en el resto del Cazador.
- **Sitios con términos en contra:** Amazon, Alibaba/AliExpress/1688, Temu y Shein prohíben robots y scrapers en sus términos. Se bloquean en el servidor y en la pantalla aunque su robots.txt lo permita (el de Amazon, por ejemplo, no bloquea las fichas ni la búsqueda). La lista está en `SITIOS_TERMINOS_EN_CONTRA` (`descarga.js`).
- **SSRF:** solo `http`/`https`, sin credenciales en la URL y sin hosts que resuelvan a redes privadas, también en cada redirección.
- **Topes:** hasta 200 fichas por fuente y 600 por corrida; hasta 3 versiones de receta por plantilla.

Esto no reemplaza la revisión legal. Leer páginas públicas de forma automatizada puede estar prohibido por los términos de un sitio aunque robots.txt lo permita. Además, si una página trae datos de personas, aplica la Ley 25.326 de Protección de Datos Personales. El scraper guarda solo datos de productos.

## Qué sitios conviene cargar

- Tiendas y mayoristas con catálogo público, sobre todo plataformas que publican datos estructurados (Shopify, WooCommerce, Tiendanube, VTEX).
- Secciones de "novedades" o "más vendidos" como URLs de inicio.
- Amazon, AliExpress, Alibaba, 1688, Temu y Shein no se pueden cargar (ver arriba). Para esos sitios queda el botón "Enviar al Cazador" (ingreso asistido). Para datos de Amazon con licencia, la alternativa es Keepa (PLAN.md, sección 3).

## Puesta en marcha

1. Aplicar la migración `20261203_cazador_scraper.sql` en Supabase.
2. Desplegar. El worker ya recibe el descargador (`server/handlers/cazador.js`).
3. En **Barridos → Fuentes web**, cargar una fuente, confirmar los términos y correr un barrido.
4. Opcional: apagar "Leer las fuentes web en cada barrido" en el perfil.

## Fuentes y créditos

Dependencias incluidas en el producto (se instalan desde npm con su licencia):

| Paquete | Licencia | Uso |
|---|---|---|
| [cheerio](https://github.com/cheeriojs/cheerio) | MIT | Parsear HTML y XML |
| [robots-parser](https://github.com/samclarke/robots-parser) | MIT | Leer robots.txt |

Proyectos y especificaciones en los que se basa el diseño. No se copió código: son proyectos en Python o de otra arquitectura, y sus ideas se reimplementaron en Node:

| Proyecto | Licencia | Qué se tomó |
|---|---|---|
| [Crawl4AI](https://github.com/unclecode/crawl4ai) | Apache-2.0 | La IA genera un esquema de selectores una vez (`JsonCssExtractionStrategy.generate_schema`) y la extracción masiva es determinística; HTML reducido para el modelo |
| [Scrapling](https://github.com/D4Vinci/Scrapling) | BSD-3-Clause | Extracción que se adapta cuando el sitio cambia de diseño (acá: detectar la receta rota y regenerarla) |
| [Scrapy](https://github.com/scrapy/scrapy) | BSD-3-Clause | Cortesía por dominio (AutoThrottle, `ROBOTSTXT_OBEY`), cola con reintentos, pipelines |
| [Crawlee](https://github.com/apify/crawlee) | Apache-2.0 | Cola de pedidos persistente, descubrimiento por sitemap, topes por corrida |
| [extruct](https://github.com/scrapinghub/extruct) | BSD-3-Clause | Leer JSON-LD, microdata y OpenGraph antes que cualquier otra cosa |
| [trafilatura](https://github.com/adbar/trafilatura) | Apache-2.0 | Limpiar el HTML (scripts, estilos, navegación) antes de analizarlo |
| [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309) | — | Reglas de robots.txt (redirecciones, 4xx = sin restricciones, 5xx = no rastrear) |
| [sitemaps.org](https://www.sitemaps.org/protocol.html) | — | Protocolo de sitemaps e índices |
| [schema.org/Product](https://schema.org/Product) | — | Campos de producto y ofertas |

Se descartó [Firecrawl](https://github.com/firecrawl/firecrawl) (AGPL-3.0): su licencia obliga a publicar el código de un servicio que lo use, y Suki se vende como SaaS.
