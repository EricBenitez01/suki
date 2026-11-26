# Cazador de productos — PLAN (Fase 0)

> Módulo de Arribo (ex Suki) para detectar, evaluar y decidir qué productos importar y vender en Mercado Libre Argentina.
> **Estado:** borrador para aprobar. No hay código de producto escrito.
> **Fecha del relevamiento:** 25/11/2026 · **Rama:** `cazador/fase-0`

---

## 0. Resumen

1. **Hay un agujero de seguridad crítico abierto** y no existe la rama `arribo-validacion` (ni en local ni en GitHub). Cualquier usuario logueado puede cambiarse el `role`, el `plan`, el `status` y el `org_id` de su perfil, y con eso leer los datos de otra organización. Propongo cerrarlo **antes** que cualquier cosa del Cazador (sección 1.2, con el SQL).
2. **La API de Mercado Libre cambió mucho.** La búsqueda abierta por palabra clave (`/sites/{SITE}/search?q=`) está cerrada para terceros. Con un token de tu app sí quedan las **tendencias** (50 palabras clave por semana, sitio y categoría), los **más vendidos** (top 20 por categoría, solo posiciones), el **buscador de catálogo**, la **competencia por producto de catálogo** y los detalles de ítems. Alcanza para un barrido semanal útil, pero **no para medir toda la competencia de un genérico que no está en catálogo**: ahí el ingreso tiene que ser asistido (pegar links, cargar el dato de Nubimetrics).
3. **Mover los tokens de ML al servidor es requisito del Cazador**, no un extra: los barridos programados corren sin navegador y hoy el token vive solo en el `localStorage` de tu navegador.
4. **Reconstruí la fórmula de margen de la planilla de pricing** (IVA débito menos crédito sobre comisión y Ads) y la verifiqué al centavo contra filas reales. **La app hoy calcula distinto** y subestima el margen (en un producto de ejemplo, ~15% por unidad). El Cazador usa una sola función, testeada contra esa planilla (los datos reales quedan fuera del repo, ver 2.3).
5. **La planilla de búsqueda de productos ya es el pipeline**: demanda, competencia, % de vendedores internacionales, FOB, MOQ, ticket/FOB, margen, specs verificadas, riesgos (ENACOM, litio, marca, juguete, temporada), comparación dentro de la familia y una escala de 1 a 4. El Cazador formaliza eso, y las decisiones históricas con su motivo sirven como historial inicial del cerebro.

**Lo que necesito de vos para arrancar:** las decisiones de la sección 11.

---

## 1. Estado del repo y parches pendientes

### 1.1 Inventario

| Ítem | Estado |
|---|---|
| **Proyecto de Supabase (26/11)** | **El dominio del proyecto no resuelve** (NXDOMAIN, también en el DNS de Google), y el bundle de producción apunta a ese proyecto. La app carga, pero no puede loguear ni leer datos. Probablemente esté pausado por inactividad o borrado: hay que revisarlo en el panel de Supabase. |
| Rama `arribo-validacion` | **No existe** (local: solo `main`; remoto `origin`: solo `main`). No encontré archivos `.patch`/`.diff` ni carpetas "arribo" en Escritorio, Descargas, Documentos ni OneDrive. |
| `main` | 7 commits adelante de `origin/main` **sin pushear** (desde `6dfb6da` hasta `80b5365`). |
| Trabajo sin commitear | 20 archivos modificados (+1.638 / −167 líneas) y 16 sin trackear, entre ellos `src/lib/margin.js`, `src/lib/alerts.js`, `AlertasPanel.jsx`, `MargenPanel.jsx`, `api/meli-update.js` y las migraciones `20260601_margin_history.sql` y `20260615_importacion_docs.sql`. **Riesgo de perderlo.** No lo toqué. Te recomiendo commitearlo y pushearlo vos antes de que empecemos a mergear ramas. |
| Tests | Vitest: 11 tests en `calculations.test.js`. Playwright: 11 specs (93 tests según el commit `6dfb6da`). |
| Secretos en git | No encontré secretos commiteados en el historial. `.env.local`, `.env.test`, `tests/.auth/` y los `deploy-*.mjs` están en `.gitignore`. |

### 1.2 Seguridad de roles en `profiles` — CRÍTICO, NO APLICADO

**Qué pasa hoy** (`supabase/schema.sql:128`):

```sql
CREATE POLICY "owner update" ON profiles FOR UPDATE USING (id = auth.uid());
```

No tiene `WITH CHECK` ni restricción de columnas. Con la `anon key` pública y su propio JWT, cualquier usuario puede hacer `update profiles set role='admin', plan='pro', status='active', org_id='<uuid de otra org>' where id = auth.uid()`. Consecuencias:

- Se salta la activación beta (`status`) y el límite del plan (`plan`).
- Se cambia a `org_id` ajeno y `my_org_id()` le devuelve esa org: **lee y escribe simulaciones, productos e importaciones de otro cliente**.
- Los UUID de otras orgs se pueden conseguir porque **`orgs` no tiene RLS** en ningún SQL del repo, y `orgs.nombre` es el email de quien se registró (fuga de emails de todos los clientes).

**Otros hallazgos del mismo tipo:**

| # | Hallazgo | Dónde | Severidad |
|---|---|---|---|
| a | `profiles` "owner update" sin restricción de columnas | `schema.sql:128` | Crítica |
| b | `orgs` sin RLS (lista todas las orgs y emails) | `schema.sql:9` | Alta (a verificar en la base real) |
| c | `payments` sin RLS | `20260527_billing_skeleton.sql` | Alta (hoy vacía, pero cualquiera puede insertar o leer) |
| d | `approve_org_plan()` es `SECURITY DEFINER` y ejecutable por cualquier usuario vía RPC: cualquiera se sube a `pro` | `20260527_billing_skeleton.sql` | Alta |
| e | `snapshot_org_margins(p_org_id)` y `snapshot_producto_margin()` son `SECURITY DEFINER` sin chequear org: se puede escribir snapshots en orgs ajenas | `20260601_margin_history.sql` (sin trackear) | Media |
| f | Las políticas de `admins_*` consultan `profiles` dentro de una política de `profiles`: "infinite recursion detected in policy". **Confirmado en Postgres 16**: con esa migración aplicada falla toda lectura de perfiles desde la app, incluido el login. | `20260527_admin_rls.sql` | Crítica si está aplicada (rompe la app); si no está aplicada, queda abierto el punto a |
| g | Inserts en `alert_rules`, `alert_events`, `margin_snapshots` e `importacion_docs` no chequean rol (un `viewer` puede escribir) | migraciones de junio | Baja |

**Parche propuesto** (borrador. Lo armo como migración en su propia rama `fix/seguridad-roles` cuando me des el OK. **No lo apliqué**):

```sql
-- a) Columnas privilegiadas bloqueadas para el propio usuario
CREATE OR REPLACE FUNCTION protect_profile_columns() RETURNS trigger AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;            -- service role / SQL editor
  IF NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.plan IS DISTINCT FROM OLD.plan THEN
    RAISE EXCEPTION 'No autorizado';                          -- nadie los cambia desde el cliente
  END IF;
  IF NEW.id = auth.uid() AND (NEW.role IS DISTINCT FROM OLD.role
                              OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'No autorizado';                          -- ni el propio rol ni el propio estado
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER trg_protect_profile_columns BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION protect_profile_columns();

DROP POLICY IF EXISTS "owner update" ON profiles;
CREATE POLICY "owner update" ON profiles FOR UPDATE
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- f) Políticas de admin sin recursión (my_org_id/my_role son SECURITY DEFINER)
DROP POLICY IF EXISTS "admins_read_org_profiles"   ON profiles;
DROP POLICY IF EXISTS "admins_update_org_profiles" ON profiles;
CREATE POLICY "admins_read_org_profiles" ON profiles FOR SELECT
  USING (org_id = my_org_id());
CREATE POLICY "admins_update_org_profiles" ON profiles FOR UPDATE
  USING (id <> auth.uid() AND org_id = my_org_id() AND my_role() = 'admin')
  WITH CHECK (org_id = my_org_id());

-- b) orgs: cada uno ve solo la suya
ALTER TABLE orgs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "org read own" ON orgs FOR SELECT USING (id = my_org_id());

-- c) payments: lectura de la propia org, escritura solo servidor
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "payments read own org" ON payments FOR SELECT USING (org_id = my_org_id());

-- d) approve_org_plan solo para el servidor
REVOKE EXECUTE ON FUNCTION approve_org_plan(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- e) snapshots: solo la propia org (el cron sin auth.uid() sigue funcionando)
--    agregar al principio de snapshot_org_margins:
--    IF auth.uid() IS NOT NULL AND p_org_id IS DISTINCT FROM my_org_id() THEN RAISE EXCEPTION 'No autorizado'; END IF;
```

**Antes de aplicarlo** necesito que corras en el SQL editor de Supabase (solo lectura) `select tablename, rowsecurity from pg_tables where schemaname='public';` y `select * from pg_policies where schemaname='public';`, para comparar con lo que hay en el repo (puede haber cosas aplicadas desde el dashboard). Tests: un spec de Playwright que intente el `update` del rol con un usuario `operador` y espere el error.

### 1.3 Tokens de ML en el servidor — NO APLICADO (requisito del Cazador)

Hoy:

- `api/meli-callback.js` redirige a `/?meli_at=<access_token>&meli_rt=<refresh_token>`: **los tokens viajan en la URL** y quedan en el historial del navegador, en los logs de Vercel y en el header `Referer`.
- El `refresh_token` se manda por query string a `/api/meli-refresh?rt=...` (otra vez a los logs).
- Los tokens viven en `localStorage` (cualquier XSS se los lleva).
- `api/meli-proxy.js`, `meli-post.js` y `meli-update.js` no validan quién llama ni qué `path` se pide. Un `path` como `@otro-host.com/x` arma `https://api.mercadolibre.com@otro-host.com/x` y el request sale **a otro host** (el proxy queda como relay abierto).

Propuesta (rama `fix/tokens-ml-servidor`):

1. Tabla `meli_connections (org_id, meli_user_id, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at)`, **sin ninguna política para clientes** (solo `service_role`). Cifrado AES-256-GCM en la función con una clave en Vercel (`MELI_TOKEN_KEY`), o Supabase Vault si preferís que lo maneje la base.
2. El callback recibe `state` (firmado, con el `user_id` de Supabase) para saber a qué org pertenece, guarda los tokens cifrados y redirige a `/?meli_ok=1` **sin tokens**.
3. El proxy exige el JWT de Supabase (`Authorization: Bearer`), resuelve la org, refresca el token si hace falta, valida que el `path` empiece con `/` y esté en una **lista blanca** de prefijos, y arma la URL con `new URL(path, 'https://api.mercadolibre.com')` verificando el host.
4. Migración suave: si hay token en `localStorage`, se manda una vez al servidor y se borra.

### 1.4 Cobro con Mercado Pago — esqueleto, sin integración

Solo existen la tabla `payments` y `approve_org_plan()`. No hay función de webhook, no hay creación de preferencias y la variable `VITE_BILLING_ENABLED` que menciona la migración no aparece en ningún archivo de `src/`. Es Fase 4 del Cazador. Requiere antes los puntos 1.2 c y d.

### 1.5 Otros hallazgos que afectan al Cazador

| Hallazgo | Impacto | Propuesta |
|---|---|---|
| `fetchItemsDetail()` usa `/items?ids=` (`src/lib/meli.js:78`). ML lo deprecó: había que migrar a `/items/bulk?ids=` **antes del 25/10/2026**, y en el bulk el campo `code` pasa a llamarse `status_code`. | **La sincronización de publicaciones puede estar rota o romperse en cualquier momento.** | Rama chica `fix/items-bulk` con prioridad. Hay que verificarlo con tu token. |
| `DEFAULTS.tc = 1399.23` en `calculations.js`. Tus planillas usan 1.570 a 1.600. | Simulaciones con TC viejo si falla dolarapi. | El Cazador siempre guarda el TC usado, de qué tipo es y con qué fecha. |
| La app calcula el margen con `IVA% × precio` (default 14%). Tu planilla descuenta el IVA débito y suma el crédito de comisión y Ads (ver 2.3). | Dos números distintos para el mismo producto. | Una sola función `margenML()` en `src/lib/pricing-ml.js`. Después migramos Catálogo, Salud y P&L a esa misma función (rama aparte). |
| El margen de la app no contempla envío gratis, cargo fijo por unidad ni cuotas por separado. | El Cazador necesita esos tres conceptos para tickets bajos (tu columna "Envío o cargo ML por u"). | Se cubre con `netoML` (lo que devuelve la calculadora de ML) o con su desglose (comisión, cargo fijo, envío, cuotas). |

---

## 2. Criterio del importador (lo que replica el Cazador)

> El análisis detallado de las planillas, productos, costos y proveedores está en `docs/privado.local/PLAN-completo.md`, que **no se versiona** (el repo es público).

### 2.1 Rubro y rol de cada producto

- **Rubro principal: tecnología** (tablets, accesorios de tablet y celular, periféricos, cámaras, audio, accesorios para auto), con un rubro secundario de bebé con electrónica.
- Cada producto tiene un **rol en la cuenta**: "ticket" (ticket alto) o "volumen" (rotación). El Cazador guarda ese rol y lo usa en el puntaje.
- Categorías ML de arranque para el perfil (verificadas con `/categories`): `MLA1648` Computación, `MLA1051` Celulares y Teléfonos, `MLA1000` Electrónica, Audio y Video, `MLA1039` Cámaras y Accesorios, `MLA1144` Consolas y Videojuegos, `MLA5725` Accesorios para Vehículos, `MLA1384` Bebés.

### 2.2 Datos que se relevan por candidato

| Dato de la planilla | Campo en el Cazador | Comentario |
|---|---|---|
| Vendidos aprox. y nivel de demanda (Alta/Media/Baja/Muy baja/Sin ventas) | observaciones de demanda + `demanda_nivel` | Umbrales por defecto: alta ≥ 5.000, media ≥ 1.000, baja ≥ 100 vendidos. **Ojo:** el "+1000 vendidos" de ML es acumulado de toda la vida de la publicación, no mensual. El Cazador lo divide por la antigüedad y lo muestra como rango (ver 6.3). |
| Competencia (publicaciones comparables, cuántas con ventas, % internacionales) | snapshot de competencia en MLA | |
| Rango de precio con ventas, ticket | distribución de precios (mín, p25, mediana, p75, máx) | El precio de la simulación sale del percentil que se elija. |
| FOB, MOQ, escalones | `cotizaciones.escalones` | La extracción con IA marca escalones irreales (precios "de anzuelo" o para cantidades absurdas). |
| Ticket / FOB | métrica rápida de prefiltro | |
| Envío o cargo ML por unidad, margen estimado | simulación | |
| Specs verificadas | ficha normalizada + `preguntas_proveedor` | Contradicciones de la ficha (resolución, tipo de pantalla, si trae WiFi) quedan como preguntas para el proveedor. |
| Riesgos | reglas duras + riesgos de la IA | Ver 2.4. |
| Comparativa en la familia | `familia_id` | Se comparan variantes dentro de una familia de producto. |
| Recomendación 1. Traer / 2. Testear / 3. En espera / 4. Descartar | `recomendacion` (1 a 4) + decisión | Misma escala. |
| Prioridades de compra (cantidad y FOB de prueba) | vista "Prioridades" | |
| Supuestos (TC, factor costo puesto/FOB, cargos ML, IVA de venta, ticket objetivo, fecha de relevamiento) | `perfil.supuestos` | Editables, versionados y con fecha. El factor costo/FOB sirve para el **prefiltro barato**; el costo real sale de `calculations.js`. |

### 2.3 Fórmula de margen de la planilla de pricing

Se cargan `precio` y `netoML` (lo que deja ML después de comisión, cargo fijo, envío y cuotas) y se aplican Ads, IVA e IIBB. La fórmula reconstruida da **exacto al centavo** contra filas reales de la planilla (fixture privado, ver `src/lib/pricing-ml.test.js`):

```
precioSinIVA   = precio / (1 + iva)                       // iva = alícuota del producto (10,5% o 21%)
ivaDebito      = precio × iva / (1 + iva)
creditoML      = (precio − netoML) × 0,21 / 1,21           // IVA 21% incluido en los cargos de ML
ads            = precio × adsPct
creditoAds     = ads × 0,21 / 1,21
iibb           = precioSinIVA × iibbPct
netoSinIVA     = netoML − ivaDebito + creditoML − ads + creditoAds − iibb
margen         = netoSinIVA − costoUnitARS                // costo puesto sin IVA (el IVA de importación es crédito)
margenSPrecio  = margen / precioSinIVA
margenSCosto   = margen / costoUnitARS
estado         = margen < 0 ? PERDIENDO : margenSCosto < 50% ? RIESGOSO : OK
```

Regla de la planilla: "**precio sano = 20 a 35% sobre precio y más de 50% sobre costo**". Queda como regla dura por defecto.

Supuesto a confirmar: la comisión de ML y los Ads llevan IVA 21% y se computa como crédito (Responsable Inscripto).

### 2.4 Riesgos recurrentes → reglas duras iniciales

Cada uno queda editable y se puede apagar:

- **WiFi o Bluetooth → ENACOM** (homologación y número RAMATEL en la publicación). En lotes chicos la homologación no se paga: marcar la intervención y sumar su costo al capital requerido.
- **220 V → Seguridad Eléctrica.**
- **Baterías de litio → carga peligrosa** (flete). Configurable: excluir o penalizar.
- **Contacto con alimentos → INAL/ANMAT.** **Juguete → certificación.**
- **Marcas registradas o imitaciones.** Excluir.
- **Historial de devoluciones** de una familia de producto. Penalizar la familia.
- **MOQ inviable** para una prueba (MOQ × FOB > tope de prueba).
- **Temporada**: si no llega antes del pico, conviene courier o descartar.
- **Competencia internacional a mitad de precio** (% de vendedores internacionales y su precio).
- **Ticket bajo**: si el cargo fijo y el envío se llevan más del X% del precio, penalizar o sugerir kit.

---

## 3. Fuentes de datos: informe por fuente

Probado el 25/11/2026 sin token desde la red local, más la documentación oficial. **Todo lo de ML con token falta verificarlo con tu token (Fase 0b).**

| Fuente | API oficial | Qué permite y qué no | Límites y costo | Recomendación |
|---|---|---|---|---|
| **ML: tendencias** `/trends/{SITE}` y `/trends/{SITE}/{CATEGORY}` | Sí, con token | 50 palabras clave por sitio (MLA, MLB, MLM, MLU, MLC, MCO, MPE) y categoría, **actualizadas semanalmente**. Tres criterios: mayor crecimiento, más deseadas, más populares. **Son palabras clave, no productos ni cantidades.** | Gratis. Rate limit general de ML (429, a confirmar). Sin token: 403. | **Usar.** Es la semilla del barrido semanal. |
| **ML: más vendidos** `/highlights/{SITE}/category/{CAT}` (también por marca y por producto) | Sí, con token | Top 20 por categoría con **posición** y tipo (`ITEM`, `PRODUCT`, `USER_PRODUCT`). **No trae cantidades.** | Gratis. Sin token: 401. | **Usar.** Es la mejor señal de demanda real por categoría y país. La serie semanal de posiciones vale más que la foto de un día. |
| **ML: buscador de catálogo** `/products/search?site_id=MLA&q=` | Sí, con token (documentado para vendedores) | Busca productos de catálogo por palabras clave, GTIN o atributos. Sirve para encontrar el equivalente en Argentina de un producto de otro país. **Muchos genéricos chinos no están en catálogo.** | Gratis. | **Usar** para matchear. Si no hay match, se pasa a ingreso asistido. |
| **ML: competencia de catálogo** `/products/{id}/items` | Sí, con token | Ofertas que compiten en un producto de catálogo: precio, vendedor, envío, tipo de publicación. Permite calcular la cantidad de vendedores y la distribución de precios **solo para productos de catálogo**. | Gratis. | **Usar.** A verificar qué campos vienen para ofertas de terceros. |
| **ML: ítems** `/items/bulk?ids=` | Sí, con token (`/items?ids=` deprecado) | Precio, `sale_price`, atributos, fotos, fecha de creación, vendedor. `available_quantity` llega en rangos de referencia para terceros. **`sold_quantity` para terceros: a verificar** (puede venir exacto, en rango o no venir). | Gratis. | **Usar.** Si `sold_quantity` viene, el delta entre barridos semanales da ventas reales del período. |
| **ML: búsqueda abierta** `/sites/{SITE}/search?q=` | **Cerrada para terceros.** La documentación actual solo muestra la búsqueda acotada a vendedor. | Sin token: 403. Hay reportes públicos de 403 también con token. | — | **No usar.** La gran consecuencia: "cuántos vendedores venden este genérico en MLA y a qué precio" no sale de la API cuando el producto no está en catálogo. |
| **ML: categorías, atributos, dominios** `/categories/{id}`, `/sites/{SITE}/domain_discovery/search` | Sí. Funcionan **sin token** | El `domain_id` se llama igual entre países (`MLA-COMPUTER_MONITORS` = `MLB-COMPUTER_MONITORS` = `MLM-COMPUTER_MONITORS`) aunque las categorías tengan IDs distintos (`MLA14407`, `MLB99245`, `MLM1656`). | Gratis. | **Usar** para el mapeo entre mercados. |
| **ML: costos por vender** `/sites/MLA/listing_prices` y envío gratis `/users/{id}/shipping_options/free` | Sí, con token del vendedor | Comisión según precio, categoría y tipo de publicación; costo de envío según dimensiones. | Gratis. | **Usar** para la simulación (reemplaza el `Neto ML` que hoy copiás a mano). |
| **Nubimetrics** | Producto con licencia (Platinum Partner de ML). Hay plan Enterprise. No encontré documentación de API pública. | Ventas, competencia y tendencias de ML con histórico. Ya se usa en la búsqueda manual. | Pago. | **Consultarles** si el plan Enterprise tiene API o exportación. Es la alternativa **con licencia** a lo que la API de ML ya no da. Mientras tanto: carga manual del dato, con fuente y fecha. |
| **Amazon EE. UU.** | **PA-API 5 se apagó el 15/05/2026.** La reemplaza la **Creators API** (OAuth, cuenta de Afiliados con ventas que califican). | BSR, precio, reseñas. Para un vendedor argentino sin tráfico de afiliados es muy difícil calificar. | — | **No es viable por la vía oficial de Amazon.** |
| **Keepa API** (licenciatario de datos de Amazon) | Sí, API paga | Histórico de precio y BSR, más vendidos por categoría, buscador de productos (a confirmar qué incluye cada plan). | Desde €49/mes (20 tokens/min). Sin prueba gratis. | **Opcional en Fase 2.** Para importar a Argentina, Amazon EE. UU. es una señal más lejana que ML Brasil o México. Propongo arrancar sin Amazon y sumarlo si los barridos de ML se quedan cortos. |
| **Alibaba.com** | No encontré una API oficial de búsqueda para compradores en este uso (la Open Platform es para vendedores e integradores aprobados). Los "Alibaba API" que aparecen (Apify, etc.) **son scrapers**. | — | — | **Ingreso asistido** (Fase 1): pegás el link (queda como referencia) y pegás el texto de la ficha o subís captura, PDF o la cotización del chat. La IA extrae FOB por escalón, MOQ, peso, medidas, certificaciones, años y rating del proveedor y % de despacho a tiempo. **Que el servidor baje la página sola sería scraping y no lo implemento sin tu aprobación.** |
| **1688** | La Open Platform oficial pide entidad china y aprobación. | — | — | Ingreso asistido, igual que Alibaba. |
| **Made-in-China** | Sin API pública conocida. | — | — | Ingreso asistido. |
| **Google Trends** | **API oficial en alfa** (anunciada en julio de 2025), por solicitud, gratis para testers aprobados. Las alternativas (SerpApi y similares) son scraping. | Estacionalidad, 5 años de histórico, escala consistente. | Gratis si te aprueban. | **Pedir acceso ya.** Mientras tanto, la estacionalidad sale de la serie de `/trends` y `/highlights` que vamos acumulando y de tu propio historial de ventas. |
| **Comercio exterior (NCM, DI, TE, intervenciones)** | ARCA (ex AFIP) publica la nomenclatura, pero no encontré una API. | — | — | **Tabla propia editable** `ncm_restricciones`, con fuente y fecha de actualización. La IA sugiere el NCM con su nivel de confianza y vos (o tu despachante) lo confirmás. Arranca cargada con los NCM de lo que ya importaste. |
| **Tipo de cambio** | dolarapi.com (la que ya usa la app; comunitaria, sin clave) | Oficial, MEP, blue. | Gratis. | **Mantener.** Se guarda el tipo de cambio, el valor y la fecha en cada simulación. Opcional: BCRA (oficial) como respaldo. |

---

## 4. Arquitectura

```
                         ┌──────────────── Navegador (React SPA) ─────────────────┐
                         │  Cazador: Tablero (kanban) · Tabla · Ficha de candidato │
                         │  Perfil de importador · Reglas · Barridos · Costos IA   │
                         └───────────────┬───────────────────────────┬────────────┘
                                         │ Supabase JS (RLS)          │ fetch + JWT Supabase
                                         ▼                            ▼
┌─────────────── Supabase ───────────────┐      ┌──────────── Vercel /api ─────────────┐
│ Postgres + RLS (org_id)                │      │ cazador/ingresar   (link/texto/archivo)│
│  cazador_* (sección 5)                 │◄────►│ cazador/enriquecer (ML: catálogo, comp.)│
│  meli_connections (solo service_role)  │      │ cazador/cotizar    (calculations.js)    │
│  cazador_jobs (cola)                   │      │ cazador/simular    (pricing-ml.js)      │
│ Storage: cazador-docs/{org_id}/...     │      │ cazador/evaluar    (Claude API)         │
│ pg_cron ──(pg_net, cada 5 min)─────────┼─────►│ cazador/tick       (procesa la cola)    │
└────────────────────────────────────────┘      │ meli-proxy (autenticado + lista blanca) │
                                                └──────┬──────────────┬────────────────┘
                                                       ▼              ▼
                                         api.mercadolibre.com    api.anthropic.com
                                         (token de la org,       (clave solo en Vercel)
                                          cifrado)
```

**Decisiones:**

1. **Un solo runtime para la lógica: funciones Node de Vercel**, igual que hoy. Supabase solo dispara el reloj: `pg_cron` + `pg_net` llaman cada 5 minutos a `/api/cazador/tick` con un secreto en el header. `tick` toma N trabajos de `cazador_jobs` (`FOR UPDATE SKIP LOCKED`), los procesa dentro del límite de tiempo de la función y deja los que faltan para la próxima vuelta. Así no dependemos del plan de Vercel para la frecuencia del cron ni sumamos Deno (Edge Functions).
2. **Lógica pura compartida en `src/lib/`**, importada por la UI y por `/api`: `calculations.js` (sin cambios de comportamiento), `pricing-ml.js` (nueva, la fórmula de 2.3), `cazador/reglas.js`, `cazador/puntaje.js`, `cazador/demanda.js`. **No se duplica nada.** `ImportacionesPanel` ya llama a `calcularComparativa` y el Cazador usa el mismo adaptador.
3. **`/api` usa la `service_role` de Supabase solo dentro del servidor** y **siempre filtra por `org_id`** explícito (la `service_role` saltea RLS). Hay un helper único `withOrg(req)` que resuelve la org desde el JWT y es el único que la entrega. Tests de que ningún handler consulta sin `org_id`.
4. **Límites por fuente**: un token bucket por fuente y por org guardado en Postgres (ML: arrancamos en 1 request/s por app y se ajusta con los headers de 429), reintentos con backoff exponencial y cada error registrado en `cazador_barrido_runs.errores`.
5. **Histórico append-only**: cada lectura de una fuente es una fila nueva en `cazador_observaciones` con fecha y fuente. Nada se pisa, así se ven tendencias y deltas.
6. **Secretos**: `ANTHROPIC_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `MELI_TOKEN_KEY` y `CAZADOR_CRON_SECRET` solo en Vercel. `.env.example` documenta los nombres sin valores.

---

## 5. Modelo de datos

Todas las tablas llevan `org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE`, RLS con `my_org_id()` y `my_role()` (sin subconsultas a `profiles`), lectura para la org y escritura para `admin`/`operador`. **Prefijo `cazador_`** porque ya existe una tabla `simulaciones` (la del cotizador).

| Tabla | Para qué | Columnas clave |
|---|---|---|
| `cazador_candidatos` | Un producto evaluado | `titulo`, `titulo_norm`, `marca`, `es_generico`, `domain_id`, `categoria_mla`, `atributos jsonb`, `variantes jsonb`, `peso_kg`, `largo/ancho/alto_cm`, `imagenes[]`, `familia_id`, `rol_cuenta` (volumen/ticket), `etapa` (detectado → enriquecido → origen → cotizado → simulado → decisión → seguimiento), `estado` (activo/en_espera/descartado/aprobado/importado), `origen_ingreso` (barrido/link/manual/cotización/planilla), `barrido_run_id`, `score_reglas`, `score_ia`, `recomendacion` (1 a 4), `producto_id` y `importacion_id` (cuando se importa), `created_by`, fechas |
| `cazador_familias` | Agrupa variantes comparables ("Dash cam auto") | `nombre`, `domain_id`, `notas` |
| `cazador_observaciones` | **Cada dato de mercado con fecha y fuente** (append-only) | `candidato_id`, `fuente` (ml_trends/ml_highlights/ml_product/ml_items/ml_competencia/nubimetrics/keepa/manual), `site_id`, `ref_externa`, `observado_at`, `precio`, `moneda`, `vendidos_valor`, `vendidos_tipo` (exacto/rango/acumulado/posición/manual), `posicion`, `metricas jsonb` (n_publicaciones, n_con_ventas, %_internacionales, precio mín/p25/p50/p75/máx, %_full), `payload jsonb` (crudo), `confianza` |
| `cazador_cotizaciones` | Oferta de proveedor | `plataforma`, `proveedor`, `url`, `escalones jsonb` [{desde, hasta, fob_usd}], `moq`, `peso_unit_kg`, `medidas_unit`, `unid_por_caja`, `peso_caja_kg`, `medidas_caja`, `dias_produccion`, `incoterm`, `certificaciones[]`, `proveedor_anios`, `proveedor_rating`, `pct_despacho_a_tiempo`, `fuente_dato` (extraído_ia/manual), `archivo_path`, `confianza_extraccion`, `verificado` |
| `cazador_simulaciones` | Cotización + simulación (versionada) | `candidato_id`, `cotizacion_id`, `version`, `inputs jsonb`, `courier jsonb`, `maritimo jsonb`, `modo_recomendado`, `precio_venta_ars`, `precio_fuente` (p. ej. "p50 de 14 publicaciones con ventas, 24/11"), `margen_unit`, `margen_s_precio`, `margen_s_costo`, `estado_margen`, `ventas_mes jsonb` {pesimista, base, optimista, confianza, método, fuentes[]}, `meses_lote`, `capital_inmovilizado_ars`, `roi_lote`, `punto_equilibrio_u`, `sensibilidad_tc jsonb`, `supuestos jsonb` (copia de los supuestos usados) |
| `cazador_evaluaciones_ia` | Salida de la IA | `simulacion_id`, `modelo`, `prompt_version`, `input_hash` (cache), `puntaje`, `fortalezas[]`, `riesgos[]`, `preguntas_proveedor[]`, `ncm_sugerido`, `ncm_confianza`, `intervenciones[]`, `recomendacion`, `explicacion`, `tokens_in`, `tokens_cache`, `tokens_out`, `costo_usd` |
| `cazador_decisiones` | Tu decisión (append-only) | `candidato_id`, `decision` (traer/testear/en_espera/descartar), `motivo_codigo` (sin_demanda, margen, moq, enacom, marca, competencia_internacional, temporada, capital, devoluciones, ficha_dudosa, otro), `motivo_texto`, `cantidad_prueba`, `score_al_decidir`, `recomendacion_ia_al_decidir`, `decidido_por` |
| `cazador_seguimiento` | Real contra simulado, por mes | `candidato_id`, `producto_id`, `mes`, `unidades_reales`, `precio_prom_real`, `margen_real`, `unidades_simuladas_base`, `desvio_pct` |
| `cazador_reglas` | Filtros duros y pesos (versionados) | `tipo` (filtro/peso), `clave`, `operador`, `valor jsonb`, `activo`, `version`, `motivo_cambio`, `cambiado_por`. Cada cambio inserta una versión nueva, así se ve cuándo y por qué cambió una regla. |
| `cazador_perfil` | "Perfil de importador" | `contenido_md` (texto libre: rubros, capital, riesgos aceptados), `supuestos jsonb` (TC y su tipo, factor costo/FOB, ticket objetivo, umbrales de demanda, capital disponible, tope de prueba, tope mensual de IA), `version` |
| `ncm_restricciones` | Tabla arancelaria e intervenciones | `org_id` (NULL = tabla base compartida), `ncm`, `descripcion`, `di_pct`, `te_pct`, `iva_pct`, `iva_adic_pct`, `ganancias_pct`, `iibb_pct`, `intervenciones[]`, `licencias`, `notas`, `fuente`, `actualizado_at`, `verificado_por` |
| `cazador_barridos` | Configuración de barridos | `nombre`, `sites[]`, `categorias[]` o `domain_ids[]`, `frecuencia` (semanal por defecto), `proximo_run_at`, `activo`, `filtros jsonb`, `modo` (programado/manual) |
| `cazador_barrido_runs` | Cada ejecución | `barrido_id`, `inicio`, `fin`, `estado`, `requests jsonb` por fuente, `nuevos`, `descartados_por_regla`, `errores jsonb` |
| `cazador_jobs` | Cola | `tipo`, `payload`, `estado`, `intentos`, `run_after`, `locked_at`, `last_error` |
| `cazador_costos_ia` | Gasto de IA | `fecha`, `modelo`, `operacion` (extracción/prefiltro/evaluación), `tokens_in`, `tokens_cache_read`, `tokens_out`, `costo_usd`, `candidato_id` |
| `meli_connections` | Tokens de ML cifrados (sección 1.3) | sin acceso desde el cliente |

**Alertas**: reuso `alert_events`, que ya existe, con `type = 'cazador_oportunidad'`. Hay que sumar ese valor al `CHECK` de `alert_rules.type`.

---

## 6. Pipeline: de dónde sale cada número

Cada número de la UI lleva una etiqueta "fuente · fecha · confianza" que se expande para ver el cálculo.

### 6.1 Etapas

1. **Detectado**: por barrido (Fase 2), por link (ML de cualquier país, Amazon como referencia o Alibaba) o por búsqueda manual. Prefiltro barato con el **factor costo puesto/FOB** de tu perfil (1,60) y las reglas duras.
2. **Enriquecido**: atributos normalizados y `domain_id`. Equivalente en MLA por (a) `/products/search` con atributos o (b) los links de MLA que pegues. Snapshot de competencia: vendedores, precios mín/p25/p50/p75/máx, % Full, % internacionales, reputación y antigüedad de las publicaciones.
3. **Origen y FOB**: una o más cotizaciones (sección 3, ingreso asistido), con escalones y MOQ.
4. **Cotizado**: `calcularComparativa()` con los datos de la cotización y el NCM. Courier y marítimo para varias cantidades (`calcSensitivity`), y cuál conviene en cada una.
5. **Simulado**: precio en el percentil elegido, `margenML()` (sección 2.3), estado OK/RIESGOSO/PERDIENDO, ventas por mes en rango, meses para vender el lote, capital inmovilizado, retorno del lote, punto de equilibrio y sensibilidad al tipo de cambio (−10%, 0, +10%, +20%).
6. **Decisión**: traer / testear / en espera / descartar, con motivo codificado y texto. Una sola tecla por opción en el tablero.
7. **Seguimiento**: al vincularlo con una importación y una publicación (`productos.ml_item_id`), un trabajo mensual lee las órdenes y llena `cazador_seguimiento`.

### 6.2 Precio de venta estimado

Percentil configurable (default p50) de las publicaciones comparables **con ventas** en MLA (tu criterio de "rango con ventas"). Se excluyen marcas que no vas a vender mediante una lista de marcas a excluir del ticket. Si hay menos de 3 comparables, la confianza es baja y se muestra la lista.

### 6.3 Ventas por mes (rango, nunca un número exacto)

Señales disponibles, de la más fuerte a la más débil:

1. **Delta semanal** de vendidos entre barridos (si la API devuelve `sold_quantity` para terceros): ventas reales del período. Necesita 2 a 4 semanas de histórico.
2. **Dato de Nubimetrics** cargado por vos (ventas de 30 días): confianza alta.
3. **Acumulado de la publicación** ("+1000 vendidos") dividido por su antigüedad en meses: confianza baja, porque el acumulado de ML viene en escalones y no se sabe cuándo se vendió.
4. **Posición en `/highlights`**: ordinal, sirve para comparar productos de la misma categoría.
5. **Tu historial**: ventas reales de productos de la misma familia o categoría (P&L), para calibrar.

Modelo: `demanda del mercado (rango) × cuota capturable`. La cuota por defecto para un vendedor nuevo es 5 a 15% y se ajusta por cantidad de competidores, posición de tu precio y % de internacionales. Da **pesimista, base y optimista** y la confianza (alta si coinciden 2 fuentes y hay 4 semanas de histórico; media con 1 fuente y algo de histórico; baja si solo hay acumulado). En Fase 3, la cuota se recalibra con tu real contra lo simulado.

---

## 7. Cerebro de criterio

### 7.1 Reglas duras (sin gastar IA)

Editables y versionadas. Las iniciales salen de 2.3 y 2.4: margen sobre precio ≥ 20%, margen sobre costo ≥ 50%, peso por unidad máximo para courier, ticket mínimo (US$), MOQ × FOB ≤ tope de prueba, excluir marcas registradas, excluir o penalizar litio, ENACOM y Seguridad Eléctrica (marcar, no excluir, salvo que elijas excluir), cantidad máxima de competidores en MLA y % máximo de internacionales a menor precio.

### 7.2 Puntaje ponderado

Criterios con peso editable y explicación por criterio: demanda en origen, demanda en MLA, brecha de precio, competencia local, margen, facilidad de importación (peso, volumen, intervenciones), riesgo (fragilidad, garantía, devoluciones de la familia, estacionalidad), capital requerido y encaje con el rol (volumen o ticket). Cada criterio muestra su valor de 0 a 100, el peso y por qué.

### 7.3 Evaluación con IA

Solo para candidatos que pasan las reglas y que vos mandás a evaluar (o los de mayor puntaje en un barrido, con tope).

- **Entrada**: ficha del candidato, simulación, competencia, cotización, perfil de importador, reglas vigentes, filas relevantes de `ncm_restricciones` y **3 a 5 decisiones pasadas parecidas** (misma familia, dominio o motivo) con su resultado real si existe.
- **Salida en JSON estructurado** (`output_config.format` con esquema): puntaje, fortalezas, riesgos, preguntas para el proveedor, NCM sugerido con confianza, intervenciones probables, recomendación 1 a 4 y explicación. Se valida contra el esquema antes de guardar.
- **Nunca decide sola**: la recomendación aparece al lado de tus botones, no los reemplaza.
- **Prompt caching**: el perfil, las reglas y las instrucciones van primero, fijos y cacheados. Lo variable (el candidato) va al final.

### 7.4 Memoria y aprendizaje

- Cada decisión con su motivo se guarda append-only. **Semilla:** importador de la planilla de búsqueda (CSV) para cargar las decisiones históricas con su motivo.
- Fase 3: con 30 o más decisiones, se recalibran los pesos para que el puntaje ordene como vos (un ajuste simple sobre decisiones y resultados, explicable, sin caja negra). Cada recalibración crea una versión nueva de los pesos con el motivo "recalibración automática del dd/mm" y vos la aprobás.

### 7.5 Costos de IA (precios de lista vigentes de la API de Claude)

| Uso | Modelo | Precio (USD por millón de tokens, entrada/salida) | Costo estimado |
|---|---|---|---|
| Extracción de cotizaciones (texto, PDF, captura) | Claude Haiku 4.5 (`claude-haiku-4-5`) | $1 / $5 | ~US$0,01 por cotización |
| Prefiltro de barrido (normalizar y agrupar títulos) | Claude Haiku 4.5, por Batch API (50% de descuento, asincrónico) | $0,50 / $2,50 | ~US$0,002 por ítem |
| Evaluación final | Claude Opus 5 (`claude-opus-5`) | $5 / $25 (lectura de cache ~10% del precio de entrada) | ~US$0,10 a 0,15 por candidato |
| Evaluación final (si querés el más capaz) | Claude Fable 5.1 (`claude-fable-5-1`) | $10 / $50 | ~US$0,25 a 0,35 por candidato |

Con tu meta de 30 evaluados por mes más barridos semanales de ~500 ítems: **entre US$5 y US$15 por mes**. Tope mensual por defecto: US$20, configurable. Al 80% avisa y al 100% se frenan las evaluaciones (la extracción sigue). Cache por `input_hash`: si el candidato no cambió, no se vuelve a evaluar.

---

## 8. Dependencias de la API de ML (revisar términos antes de la Fase 2)

Todo con **una app registrada a nombre del proyecto**, con el token de la cuenta vendedora de cada organización, solo endpoints documentados públicamente y respetando los límites.

| # | Endpoint | Uso en el Cazador | Fase |
|---|---|---|---|
| 1 | `GET /trends/{SITE}` y `/trends/{SITE}/{CATEGORY}` (MLA, MLB, MLM, MLU, MLC, MCO) | Semilla del barrido | 2 |
| 2 | `GET /highlights/{SITE}/category/{CAT}` y `/highlights/{SITE}/product/{ID}` | Señal de demanda | 2 |
| 3 | `GET /products/search?site_id=...&q=` | Equivalente en MLA | 1 |
| 4 | `GET /products/{ID}` y `/products/{ID}/items` | Ficha y competencia de catálogo | 1 |
| 5 | `GET /items/bulk?ids=` | Detalle de publicaciones (propias y comparables) | 1 |
| 6 | `GET /categories/{ID}`, `/categories/{ID}/attributes`, `/sites/{SITE}/domain_discovery/search` | Normalización y mapeo entre países | 1 |
| 7 | `GET /sites/MLA/listing_prices` | Comisión por vender | 1 |
| 8 | `GET /users/{ID}/shipping_options/free` | Costo de envío gratis | 1 |
| 9 | `GET /orders/search?seller=...` (ya se usa) | Seguimiento real contra simulado | 3 |

**Preguntas abiertas sobre términos:** (a) ¿usar los endpoints 1 y 2 de **otros países** con un token de una cuenta MLA está dentro de los términos de la app? (b) Para venderlo como SaaS (Fase 4), ¿hace falta certificar la app o sumarse al Developer Partner Program? (c) ¿Se pueden guardar observaciones históricas (precios y posiciones) de publicaciones de terceros?

**Otros términos a revisar** antes de cada fuente nueva: Keepa (uso comercial y redistribución), Nubimetrics (si permiten usar sus datos dentro de otra herramienta), Google Trends alfa (uso comercial).

---

## 9. Riesgos

| Riesgo | Probabilidad | Mitigación |
|---|---|---|
| ML cierra o restringe más endpoints (ya pasó con la búsqueda y con `/items?ids=`) | Alta | Adaptadores por fuente detrás de una interfaz única; ingreso asistido siempre disponible; monitoreo de errores 403/401 por endpoint en cada barrido. |
| Sin datos de competencia para genéricos fuera de catálogo | Alta | Pegar links de MLA comparables (la app lee esos ítems puntuales por API), cargar el dato de Nubimetrics y mostrar la confianza baja cuando falta información. |
| `sold_quantity` no disponible para terceros | Media | La demanda se apoya en highlights, Nubimetrics y tu historial, con rangos más anchos. Se confirma en Fase 0b. |
| Términos de uso de la API (sección 8) | Media | Revisarlos **antes de la Fase 2**. La Fase 1 usa casi solo datos que se cargan a mano y endpoints de catálogo y costos de la propia cuenta. |
| Estimaciones que parecen más precisas de lo que son | Media | Siempre rango, confianza y fuente. Comparación real contra simulado visible. |
| Costo de IA fuera de control | Baja | Tope mensual, cache, Haiku para lo masivo y Batch API para los barridos. |
| La IA inventa un NCM o una intervención | Media | Siempre como sugerencia con confianza. La tabla `ncm_restricciones` verificada manda. |
| Fuga entre organizaciones por usar `service_role` en `/api` | Media | Helper único `withOrg` y tests de aislamiento entre orgs en cada endpoint. |
| Trabajo sin commitear en `main` | Alta | Que lo commitees y pushees antes de mergear ramas del Cazador. |

---

## 10. Fases

Cada fase va en ramas chicas desde `main`, con PR, tests (Vitest para lógica, Playwright para flujos) y sin secretos.

### Fase 0.5: seguridad y deuda bloqueante (antes del Cazador)
1. `fix/seguridad-roles`: sección 1.2 + test de Playwright de escalada de rol.
2. `fix/items-bulk`: migrar a `/items/bulk` + test con el mock de ML que ya existe (`tests/e2e/helpers/ml-mock.js`).
3. `fix/tokens-ml-servidor`: sección 1.3.

### Fase 0b: sonda de endpoints (1 día)
Script de solo lectura `scripts/cazador/sonda-ml.mjs` que corrés vos con tu token (variable de entorno, nunca en el repo). Prueba los endpoints de la sección 8 en los 6 sitios y guarda **qué campos vienen** (sin datos personales). Con eso cierro las dudas marcadas "a verificar".

### Fase 1: MVP asistido (lo usás vos)
1. `src/lib/pricing-ml.js` + tests con las 10 filas de tu planilla.
2. Migración de las tablas `cazador_*` + RLS + tests de aislamiento entre orgs.
3. Ingreso: pegar link o texto, o subir PDF o captura → extracción con Haiku → ficha editable con lo que se extrajo resaltado para revisar.
4. Enriquecimiento ML: catálogo, competencia, links de MLA pegados, dato manual de Nubimetrics.
5. Cotización (adaptador candidato → `calcularComparativa`) y simulación con rangos y sensibilidad.
6. Reglas duras y puntaje.
7. Evaluación con IA y control de costos.
8. Tablero kanban, tabla y ficha con "de dónde sale cada número".
9. Decisión con motivo e importación de tus planillas como historial semilla.
10. "Pasar a importación": crea la importación y el producto en catálogo con los datos del candidato.

**Criterio de aceptación:** de link a evaluación de IA en menos de 2 minutos (medido en un test de Playwright con mocks y en una prueba real tuya); cada número con fuente y fecha.

### Fase 2: descubrimiento automático
Barridos semanales (y ejecución manual eligiendo mercados y categorías) con tendencias y más vendidos por sitio y categoría, mapeo por `domain_id` a MLA, prefiltro con reglas, agrupación en familias, histórico de observaciones y alertas (en la app con `alert_events`; mail opcional, ver 11). Opcional según 3: Keepa y Google Trends.

### Fase 3: aprendizaje
Seguimiento mensual real contra simulado, recalibración de pesos y de la cuota capturable, e informes de qué familias, categorías y roles te funcionan.

### Fase 4: producto vendible
Plan "Cazador" con límites por organización (barridos, evaluaciones, tope de IA), onboarding con asistente de perfil de importador, cobro con Mercado Pago (requiere 1.2 c y d) y página de venta.

---

## 11. Decisiones que necesito de vos

1. **¿Aplico primero el parche de seguridad (1.2)?** Antes necesito el resultado de las dos consultas de solo lectura de 1.2 en tu Supabase.
2. **Orden de la Fase 0.5**: propongo seguridad de roles → `/items/bulk` → tokens al servidor. ¿Va?
3. **Términos de la API de ML** (sección 8): revisarlos antes de la Fase 2. La Fase 1 no depende de barrer otros países.
4. **Amazon**: ¿arrancamos sin Amazon y evaluamos Keepa (desde €49/mes) en la Fase 2?
5. **Nubimetrics**: ¿qué plan tenés? ¿Les preguntás si tienen API o exportación?
6. **Google Trends**: ¿pedís acceso a la API alfa?
7. **Modelo para la evaluación final**: Opus 5 (~US$0,12 por candidato) o Fable 5.1, el más capaz (~US$0,30). Propongo Opus 5 por defecto y que se pueda cambiar.
8. **Plan de Vercel** (Hobby o Pro): define el tiempo máximo por función. El diseño con la cola funciona en los dos.
9. **Mail para alertas**: ¿te alcanzan las alertas dentro de la app o sumamos un proveedor de mail (por ejemplo Resend, un servicio nuevo)?
10. **El trabajo sin commitear en `main`**: ¿lo commiteás y pusheás vos antes de que empecemos?
