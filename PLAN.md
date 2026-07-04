# PROMPT PARA CODEX — Construir "HeadacheTracker" (app de calendario de dolores de cabeza en Cloudflare)

> Copia todo este documento como prompt para el agente. Está escrito como instrucciones directas y específicas.

---

Eres un agente de programación trabajando en el repositorio `headachetracker` (actualmente vacío, solo tiene `.git`). Construye **desde cero** una aplicación web personal para registrar dolores de cabeza y tomas de medicamento, desplegable en **Cloudflare Workers** con base de datos **D1**. Sigue estas instrucciones exactamente. No agregues frameworks de frontend (React, Vue, etc.) ni pasos de build para el frontend. No inventes features fuera de lo especificado.

## 1. Contexto del usuario (para que los textos tengan sentido)

- El médico del usuario le pidió llevar un calendario de dolores de cabeza.
- Tratamiento: **Migtan** = pastilla de rescate, se toma cuando duele la cabeza (puede ser más de una vez al día). **Flunarizina** = pastilla preventiva, se toma **todas las noches** haya o no dolor.
- Toda la interfaz debe estar **en español**.
- Uso principal: desde el celular, registros en segundos con un dedo. Diseño mobile-first obligatorio.

## 2. Stack y restricciones técnicas

- **Cloudflare Worker** único que sirve los archivos estáticos (assets) y la API. NO usar Cloudflare Pages.
- **D1** (SQLite) como base de datos, binding llamado `DB`.
- **Hono** (última versión estable) como router de la API en el Worker. TypeScript en `src/index.ts`.
- **Frontend**: HTML/CSS/JS vanilla en `public/`, sin bundler, sin dependencias externas, sin CDNs. Una sola página (SPA por secciones mostradas/ocultadas con JS).
- **Wrangler** como única herramienta de dev/deploy, instalada como devDependency.
- Node ya está instalado en la máquina (v25). No uses pnpm ni yarn; usa **npm**.

## 3. Estructura de archivos exacta a crear

```
headachetracker/
├── PLAN.md                  # copia de este mismo documento
├── package.json
├── tsconfig.json
├── wrangler.jsonc
├── migrations/
│   └── 0001_init.sql
├── src/
│   └── index.ts
└── public/
    ├── index.html
    ├── app.js
    └── styles.css
```

`wrangler.jsonc` debe incluir: `name: "headachetracker"`, `main: "src/index.ts"`, fecha de compatibilidad reciente, `assets` apuntando a `./public` con `binding: "ASSETS"` y configurado para que las rutas `/api/*` lleguen al Worker (usa `"run_worker_first": ["/api/*"]`), y el binding de D1:

```jsonc
"d1_databases": [
  { "binding": "DB", "database_name": "headachetracker", "database_id": "PLACEHOLDER-REEMPLAZAR-AL-DESPLEGAR" }
]
```

## 4. Base de datos — `migrations/0001_init.sql` (usar exactamente este esquema)

```sql
CREATE TABLE episodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,            -- 'YYYY-MM-DD' (fecha local del usuario)
  start_time TEXT,               -- 'HH:MM' o NULL
  end_time TEXT,                 -- 'HH:MM' o NULL si todavía duele
  intensity INTEGER NOT NULL CHECK (intensity BETWEEN 0 AND 10),
  symptoms TEXT NOT NULL DEFAULT '[]',  -- JSON array de strings
  triggers TEXT NOT NULL DEFAULT '[]',  -- JSON array de strings
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_episodes_date ON episodes(date);

CREATE TABLE doses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,            -- 'YYYY-MM-DD'
  time TEXT NOT NULL,            -- 'HH:MM'
  med TEXT NOT NULL CHECK (med IN ('migtan','flunarizina')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_doses_date ON doses(date);
```

Importante: las fechas y horas las manda **el cliente** (hora local del teléfono). El servidor nunca calcula "hoy" con UTC.

## 5. Autenticación por PIN (implementar exactamente así)

- Secreto del Worker llamado `PIN` (se configura con `wrangler secret put PIN`; para dev local, ponlo en un archivo `.dev.vars` con `PIN=1234` y agrega `.dev.vars` a `.gitignore`).
- `POST /api/login` con body `{"pin": "..."}`. Si el PIN coincide, responde `Set-Cookie` con una cookie `session` que contenga un token HMAC-SHA256 (usa Web Crypto `crypto.subtle`, clave derivada del propio PIN, payload = fecha de expiración a 180 días). Cookie con `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=15552000`. Si no coincide: 401 `{"error":"PIN incorrecto"}`.
- Middleware de Hono que proteja todas las rutas `/api/*` excepto `/api/login`: sin cookie válida → 401. El frontend, al recibir 401, muestra la pantalla de PIN.
- Los assets estáticos NO se protegen (la página se puede cargar; los datos no salen sin cookie).

## 6. API — contrato exacto

Todas las respuestas en JSON salvo el CSV. Valida entradas; ante datos inválidos responde 400 con `{"error":"..."}`.

| Método y ruta | Body / query | Respuesta |
|---|---|---|
| `POST /api/login` | `{pin}` | `{ok:true}` + cookie |
| `GET /api/day?date=YYYY-MM-DD` | — | `{episodes:[...], doses:[...]}` del día |
| `POST /api/episodes` | `{date, start_time?, end_time?, intensity, symptoms?, triggers?, notes?}` | episodio creado (con `id`) |
| `PUT /api/episodes/:id` | mismos campos, parciales | episodio actualizado |
| `DELETE /api/episodes/:id` | — | `{ok:true}` |
| `POST /api/doses` | `{date, time, med, notes?}` | dosis creada (con `id`) |
| `PUT /api/doses/:id` | `{date?, time?, notes?}` | dosis actualizada |
| `DELETE /api/doses/:id` | — | `{ok:true}` |
| `GET /api/month?m=YYYY-MM` | — | ver abajo |
| `GET /api/export.csv` | — | CSV, `Content-Disposition: attachment; filename="dolores_de_cabeza.csv"` |

`GET /api/month` devuelve todo lo necesario para pintar el calendario en UNA llamada:

```json
{
  "days": {
    "2026-07-03": { "max_intensity": 7, "episode_count": 1, "migtan_count": 2, "flunarizina": true }
  },
  "summary": {
    "days_with_pain": 4,
    "total_migtan": 6,
    "flunarizina_nights": 27,
    "days_in_month": 31,
    "migtan_overuse_warning": false
  }
}
```

`migtan_overuse_warning` es `true` si `total_migtan >= 10` en el mes.

CSV: una fila por registro, columnas `tipo,fecha,hora_inicio,hora_fin,intensidad,medicamento,sintomas,desencadenantes,notas` donde `tipo` es `episodio` o `toma`. Ordenado por fecha y hora. Separador coma, valores con comillas cuando haga falta, BOM UTF-8 al inicio para que Excel muestre bien las tildes.

## 7. Frontend — pantallas exactas (`public/`)

SPA con 4 vistas controladas por JS (mostrar/ocultar `<section>`): **login**, **hoy**, **episodio** (formulario), **calendario**. Navegación inferior fija con 2 pestañas: "Hoy" y "Calendario". Botones táctiles grandes (mínimo 48px de alto). Paleta simple y limpia; usa una fuente del sistema.

### Vista Login
Campo numérico para el PIN + botón "Entrar". Mensaje de error si es incorrecto.

### Vista "Hoy" (pantalla principal)
1. Fecha de hoy en grande (formato "viernes 4 de julio").
2. Tres botones grandes apilados:
   - **"💊 Tomé Migtan"** → un toque crea `POST /api/doses` con fecha/hora actual local y refresca. Muestra debajo cuántas veces hoy: "Hoy: 2 tomas (10:15, 14:30)".
   - **"🌙 Tomé Flunarizina"** → igual, pero si ya hay una hoy, el botón cambia a estado tomado: "🌙 Flunarizina ✓ 21:30" (deshabilitado; la toma se puede borrar desde la lista del día).
   - **"🤕 Registrar dolor de cabeza"** → navega a la vista episodio.
3. Lista de registros de hoy (episodios y tomas) con hora, resumen y botones ✏️ editar / 🗑️ borrar (borrar pide `confirm()`).
4. Si hay un episodio de hoy sin `end_time`, mostrar un banner "¿Ya pasó el dolor?" con botón **"Ya pasó"** que hace `PUT` con `end_time` = hora actual.

### Vista Episodio (crear y editar)
- **Intensidad 0–10**: `input type="range"` grande, con el número elegido visible en grande y color de fondo que va de verde (0) a rojo (10). Único campo obligatorio.
- **Síntomas** (chips/toggles multiselección): Náusea, Vómito, Aura, Sensibilidad a la luz, Sensibilidad al ruido, Mareo.
- **Hora de inicio**: `input type="time"` con valor por defecto = hora actual. **Fecha**: `input type="date"` por defecto hoy (permite registrar días pasados olvidados).
- **Duración**: `input type="time"` de hora fin, opcional, junto a un checkbox "Todavía me duele" que lo deshabilita y guarda `end_time = null`.
- **Desencadenantes** (chips): Estrés, Dormí mal, Ayuno, Alcohol, Pantallas, Clima.
- **Notas**: `textarea`.
- Botones "Guardar" y "Cancelar". Guardar con solo la intensidad debe funcionar (2 toques en total).

### Vista Calendario
- Selector de mes (‹ julio 2026 ›). Datos de `GET /api/month`.
- Cuadrícula de calendario (lunes primero). Cada día: fondo coloreado según `max_intensity` (escala verde→amarillo→naranja→rojo; sin episodios = fondo neutro), número de 💊 si hubo Migtan, punto 🌙 si hubo Flunarizina.
- Tocar un día → panel con el detalle (`GET /api/day`) y botones para agregar/editar/borrar registros de ese día.
- Debajo, **tarjeta de resumen del mes**: "Días con dolor: X", "Migtan: X tomas", "Flunarizina: X de Y noches". Si `migtan_overuse_warning`, mostrar aviso destacado: "⚠️ Más de 10 Migtan este mes — coméntalo con tu médico (riesgo de cefalea por sobreuso)".
- Dos botones: **"🖨️ Imprimir / PDF"** (llama `window.print()`) y **"⬇️ Exportar CSV"** (navega a `/api/export.csv`).

### Estilos de impresión (`@media print` en styles.css)
Al imprimir desde la vista calendario: ocultar navegación y botones, mostrar solo título con el mes, la cuadrícula del calendario y la tarjeta de resumen, en tinta oscura sobre blanco, cabiendo en una página carta vertical.

### PWA ligera
Incluir `<meta name="viewport">`, `theme-color`, y un `manifest` inline o mínimo para que "Añadir a pantalla de inicio" en el teléfono se vea decente (nombre "Dolores de cabeza", icono emoji o SVG inline simple). NO implementar service worker ni modo offline.

## 8. Orden de trabajo y comandos

1. Copia este documento a `PLAN.md` en la raíz del repo.
2. `npm init -y`, luego `npm install hono` y `npm install -D wrangler typescript @cloudflare/workers-types`. Crea `tsconfig.json` apropiado para Workers. Agrega `.gitignore` (node_modules, .dev.vars, .wrangler).
3. Crea `wrangler.jsonc`, `migrations/0001_init.sql`, `src/index.ts`, `public/*` según lo especificado.
4. Scripts en `package.json`: `"dev": "wrangler dev"`, `"deploy": "wrangler deploy"`, `"db:migrate:local": "wrangler d1 migrations apply headachetracker --local"`, `"db:migrate:remote": "wrangler d1 migrations apply headachetracker --remote"`.
5. **Prueba local completa**: `npm run db:migrate:local` y `npm run dev`. Con `.dev.vars` conteniendo `PIN=1234`. Verifica con curl o navegador:
   - login con PIN malo → 401; con `1234` → cookie.
   - crear dosis migtan, dosis flunarizina, episodio con solo intensidad, episodio completo con fecha pasada;
   - `GET /api/month` refleja los conteos correctos;
   - `/api/export.csv` descarga con tildes correctas;
   - la UI: los 3 botones de "Hoy" funcionan, el calendario pinta colores e iconos, editar y borrar funcionan.
6. Haz commits con mensajes claros en español a medida que avanzas (al menos: scaffold, backend/API, frontend, listo para deploy).

## 9. Despliegue (requiere acción del usuario — PAUSA y pídeselo)

Estos pasos necesitan la cuenta Cloudflare del usuario. Cuando llegues aquí, detente y dale al usuario estas instrucciones para correr él mismo (o córrelas si él ya autorizó el login):

```bash
npx wrangler login                                        # abre el navegador
npx wrangler d1 create headachetracker                    # copiar database_id a wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put PIN                               # el usuario elige su PIN real
npm run deploy                                            # → https://headachetracker.<subdominio>.workers.dev
```

Después del deploy, dile al usuario que abra la URL en el celular, entre con su PIN y use "Añadir a pantalla de inicio".

## 10. Criterios de aceptación (verifícalos todos antes de dar por terminado)

- [ ] Registrar un Migtan toma exactamente 1 toque desde "Hoy".
- [ ] Registrar Flunarizina toma 1 toque y el botón queda en ✓ el resto del día.
- [ ] Registrar un episodio solo con intensidad toma 2 toques.
- [ ] Se puede registrar/editar un día pasado desde el calendario.
- [ ] El calendario muestra colores por intensidad y los iconos 💊/🌙 correctos.
- [ ] El resumen mensual y el aviso de sobreuso (≥10 Migtan) calculan bien.
- [ ] `window.print()` desde calendario produce una página limpia de una hoja.
- [ ] El CSV abre en Excel con tildes correctas y una fila por registro.
- [ ] Sin cookie válida, ningún endpoint `/api/*` (salvo login) devuelve datos.
- [ ] Todo el texto visible está en español y la app es cómoda en pantalla de celular (probar viewport 390px).

## Notas de costos (ya verificado, no investigar de nuevo)

El plan gratuito de Cloudflare Workers + D1 cubre esto sin costo (D1 free: 5 GB, 5M lecturas/día, 100K escrituras/día; en plan Free no se factura por excedentes, solo se pausa hasta el día siguiente). No se necesita dominio propio: se usa `*.workers.dev`.
