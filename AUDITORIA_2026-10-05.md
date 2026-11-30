# Auditoría de Obligo — preparación para comercializar

Fecha: 5/10/2026. Alcance: código en `obligo/` (incluido el trabajo sin commitear: Contabilidad, `nube.js`, `NubeUI.jsx`), bundle publicado y base de Supabase (sólo lectura).
Nota: mientras se auditaba, otra sesión estaba agregando la nube (Supabase). Los números de línea son aproximados (±15).

Etiquetas: **CONFIRMADO** (verificado) · **PROBABLE** · **A VERIFICAR** (contrastar con DGI/BPS/abogado).

---

## Veredicto

Hoy Obligo es una buena herramienta **a medida para dos estudios**, no un producto vendible. El motor de obligaciones, el boleto 2908, la lectura de certificados y el PDF multiempresa son diferenciales reales. Pero hay que resolver tres cosas antes de mostrársela a alguien de afuera:

1. **Seguridad y privacidad:** hay datos reales de clientes y credenciales dentro del JavaScript público.
2. **Multi-estudio real:** sumar un estudio nuevo hoy exige programar.
3. **Confiabilidad de los cálculos:** hay errores en sueldos/BPS y calendarios que vencen en enero 2027, y no hay tests.

---

## P0 — Bloqueantes (antes de cualquier demo o venta)

| # | Hallazgo | Dónde | Estado |
|---|---|---|---|
| 1 | **Credenciales reales de clientes en el bundle público** (4 contraseñas gub.uy, 5 PIN FOCER) + contraseñas de login de los dos estudios en texto plano. Se descarga también desde la landing pública. | `Obligo.jsx:199-208`, `:484-560` | CONFIRMADO en producción |
| 2 | **Datos de 49 clientes reales en el bundle** (nombres, 36 RUT, números BPS/MTSS) y el ID de la planilla Google de DELMAU. | `CLIENTS_INIT`, `CLIENTS_LASER`, `Contabilidad.jsx:13` | CONFIRMADO |
| 3 | **XSS guardado en recibos y reportes PDF:** el HTML se arma sin escapar (nombre de cliente, cargo de empleado, notas…). Un texto malicioso en cualquiera de esos campos lee todo el localStorage (datos, frase de cifrado, token de Supabase). | `reciboHTML ~:1748`, `imprimirRecibos ~:1804`, `generarReportePDF ~:2093` | CONFIRMADO por lectura de código |
| 4 | **Sumar un 3er estudio requiere código** (usuarios, marcas, `hostStudio`, seeds, prefijos `gc_/ls_`, ~22 condiciones `=== "laser"`). Un miembro de la nube con otro estudio cae en los datos y la marca de VC. | `handleLogin ~:4010`, `:113-122` | CONFIRMADO |
| 5 | **Calendario DGI sólo para 2026.** El período 12/2026 ya vence con día 22 fijo para todos (CEDE y no CEDE). | `VTO_DGI ~:168`, `vtoDGI ~:174` | CONFIRMADO, impacta en ~3 meses |
| 6 | **Ley 18.331:** sin política de privacidad, términos, contrato de encargado de tratamiento, inscripción de la base en la URCDP ni evaluación de la transferencia internacional (región de Supabase). | Landing y app | CONFIRMADO |

**Acción inmediata (independiente de la venta):** dar por comprometidas y rotar las claves gub.uy y PIN FOCER expuestas, sacarlas del código y republicar. Siguen en el historial de git y en deploys viejos de Vercel.

---

## P1 — Cálculos tributarios y laborales

| # | Hallazgo | Dónde | Estado |
|---|---|---|---|
| 7 | **El boleto BPS no incluye aportes patronales** (jubilatorio 7,5%, FONASA 5%, FRL, FGCL). Sueldo $50.000 → muestra ~$9.800, debería ~$16.100. | `aportesBPS ~:336` | CONFIRMADO |
| 8 | **Dos motores de sueldo que se contradicen:** `calcNomina` (FRL 0,125%, FONASA 3% + 1,5% por hijo) vs `calcRecibo` (FRL 0,1%). FONASA real: 3% / 4,5% / 6% con hijos (no por hijo) / +2% cónyuge. | `~:393-401`, `~:1699` | CONFIRMADO |
| 9 | **"Precargar año" congela IRAE e IVA mínimo** como importe manual y anula el cálculo por coeficiente. | `precargarAnio ~:2676`, `calc2908 ~:306` | CONFIRMADO |
| 10 | **`TODAY` en UTC:** después de las 21 h en Uruguay lo de hoy aparece vencido; además no se actualiza si la app queda abierta de un día para otro. | `~:156` | CONFIRMADO |
| 11 | BPS vence siempre el 21, sin correr por fin de semana o feriado (21/11/2026 es sábado). | `~:173` | PROBABLE |
| 12 | Límite Literal E configurado en 4.000.000 UI (ese es el del ficto de IRAE); debería ser 305.000 UI. Monotributo unipersonal probablemente ~183.000 UI. Hoy sólo se muestran. | `~:614` | CONFIRMADO / PROBABLE |
| 13 | Aportes jubilatorios sin tope de aportación. | `~:1699` | PROBABLE |
| 14 | IRPF Cat. II: escala correcta, pero el 14%/8% compara contra el 70% de lo facturado (A VERIFICAR); no descuenta retenciones; aplica ficto a unipersonales con rentas empresariales. | `~:1599-1640` | PROBABLE |
| 15 | Aviso de DJ anual desaparece justo antes del vencimiento (4.º mes). | `~:281` | PROBABLE |
| 16 | BPC de respaldo 6756 en dos lugares (resto usa 6864). Salario mínimo sin actualizar al 1/7/2026. | `~:1700`, `~:1941` | CONFIRMADO |
| 17 | Antigüedad por días/365: cumple un día antes. | `~:1682` | CONFIRMADO |
| 18 | Lector de CFE: notas de crédito suman positivo; `num("1.500")` → 1,5; tipo de cambio de venta (A VERIFICAR: DGI usa interbancario comprador del día hábil anterior). | `lectores.js:16-37, ~460` | PROBABLE |
| 19 | No implementado: aguinaldo, salario vacacional, retención IRPF de dependientes, anticipo IRPF, ventas mixtas 22%/10%. | — | — |
| 20 | **No hay ningún test.** Calendario, tasas BPS y escala IRPF sólo se cambian tocando código. | — | CONFIRMADO |

---

## P1 — Datos y persistencia

| # | Hallazgo | Dónde |
|---|---|---|
| 21 | **Proveedores y meses cerrados no se guardan** (`useState([])`): se pierden al recargar o cuando el service worker recarga solo tras un deploy. | `~:3980-3981` |
| 22 | **La migración del seed de Laser resucita lo borrado** (clientes eliminados, empleados dados de baja, campos vaciados) y escribe con `setItem` directo, sin verificar ni respaldar. Con la nube activa, lo resucitado se sube a todos los equipos. | `~:4037` |
| 23 | Quedan escrituras armadas desde el `client` del closure (no `updCli`): EmpBlock, addTask, incidencias, certificados, trámites, `aplicarCert/aplicarRec`, cotizaciones tras `await`. Es el mismo patrón que causó la pérdida del 8/8. | `~:1472`, `~:2745-2756` |
| 24 | Restaurar copia sólo valida que haya clientes; no valida versión ni esquema, no incluye contabilidad/proveedores, y la copia lleva credenciales en claro. Con la nube, restaurar una copia vieja marca como borrados en la nube los clientes que no estén en la copia. | `~:3451`, `~:3732`, `nube.js` |
| 25 | Cada tecla serializa todos los clientes, escribe y relee localStorage, y redibuja toda la app. Va a trabarse cuando crezcan los datos (tope 5 MB, con `_bk` y `_antes_nube` duplicando). | `guardarTodo ~:3996` |
| 26 | Respaldo local de una sola generación por día: un error que se descubre al día 2 ya está en el respaldo. | `respaldoDiario ~:455` |

---

## P1 — Seguridad (además de P0)

| # | Hallazgo | Dónde |
|---|---|---|
| 27 | La frase de cifrado de credenciales se guarda en claro en localStorage: el cifrado sólo protege lo que está en Supabase, no el equipo. | `nube.js:~92` |
| 28 | Los roles sólo ocultan pantallas: la secretaria ve todas las credenciales. El rol de la nube se cachea en `obligo_miembro` y se puede editar a mano. En el servidor, cualquier miembro puede modificar registros, sin chequeo de rol. | `CredRow ~:778`, `nube.js:32,45` |
| 29 | En hosts sin subdominio (vercel.app, localhost) entran los dos estudios y comparten localStorage; logout no borra nada. | `hostStudio ~:119` |
| 30 | `xlsx@0.18.5` con vulnerabilidades altas sin parche, usado en runtime sobre archivos subidos (está en devDependencies, por eso `npm audit --omit=dev` no lo ve). Pasar al tarball oficial de SheetJS 0.20.x. | `Contabilidad.jsx:74` |
| 31 | Sin headers de seguridad (CSP, frame-ancestors, Referrer-Policy). | `vercel.json` |
| 32 | Contabilidad exige compartir la planilla de Google como "cualquiera con el enlace". | `contab/fuente.js:31` |
| 33 | Supabase: protección contra contraseñas filtradas apagada. La política UPDATE directa permite saltear el control de versiones de `obligo_guardar` (el historial igual lo registra). | Supabase Auth / RLS |

**Lo que está bien:** RLS por estudio en `obligo_registros`, `obligo_historial` y `obligo_miembros`; versión optimista contra pisadas; historial automático de cambios; credenciales cifradas AES-GCM antes de subir; pdfjs no afectado por CVE-2024-4367; export Excel sin inyección de fórmulas.

---

## P2 — Producto y comercial

- **Landing:** falta precio, contacto, demo o prueba, registro, términos y privacidad. Promete cosas que hoy no cumple: "multi-estudio con marca propia", "vencimientos por último dígito de RUT" (el código dice que en 2026 no depende del dígito), "BPS día 10" (el código usa 21), "convenios precargados" (sólo grupos 15 y 1/12), "nada se vence sin aviso" (sólo notificación con la app abierta).
- **Primer uso:** no hay asistente de alta ni estados vacíos útiles; la app asume datos sembrados. `AL_DIA_HASTA="2026-07-30"` marcaría como hechas las tareas de un estudio nuevo.
- **Faltantes frente a la competencia:** portal del cliente, guardar documentos, email/push, facturación de honorarios con e-Factura, integración DGI/BPS, importar Excel de proveedores y facturas ("Próximamente").
- **Contabilidad** no es contabilidad general (sin asientos ni libros): lee la planilla de un solo cliente.
- **Marca fija de un estudio:** título "Obligo. — VCEstudio", "GestCont" en iPhone, paquete `gestcont-uy`, "Delegar a" lista usuarios de VC también en Laser, config "Contraseña admin" que no hace nada.
- **Accesibilidad:** 118 labels sin `htmlFor`, un solo `aria-label`, botones de ícono sin nombre.

## P3 — Ingeniería

- Un archivo de 915 KB; ~557 KB son logos en base64. Chunk principal de 1,28 MB (582 KB gzip).
- Sin tests, ESLint, TypeScript ni CI.
- Trabajo sin commitear: Contabilidad, `contab/`, `nube.js`, `NubeUI.jsx`, `Obligo.jsx`.
- README obsoleto, `.env.example` sin `VITE_SUPABASE_*`, `netlify.toml` y `vercel.json` a la vez, `terser`/`xlsx` en la sección equivocada de package.json, manifest cacheado como inmutable por un año.
- El worker de pdf.js no está precacheado: la lectura de PDF no funciona sin conexión.

---

## Hoja de ruta sugerida

**Fase 0 — esta semana (incidente):** rotar las credenciales expuestas → sacar seeds y usuarios del bundle → separar la landing de la app → escapar el HTML de los reportes y agregar CSP → no guardar la frase de cifrado.

**Fase 1 — base de producto (4-6 semanas):**
- Supabase como fuente de verdad, con tablas `estudios` / `miembros` / `clientes`, RLS por `estudio_id` y roles controlados en el servidor.
- Auth de Supabase para todos, con invitaciones y recuperación de contraseña.
- Marca y módulos guardados en la tabla `estudios`, en lugar de `MARCAS` y `=== "laser"`.
- Onboarding: alta de estudio, importación de clientes desde Excel y estados vacíos.
- Respaldos del lado del servidor (PITR) y export con versión de esquema.

**Fase 2 — confiabilidad de cálculos:**
- Separar el motor tributario a un módulo con tests.
- Unificar `calcNomina`/`calcRecibo` y agregar aportes patronales.
- Calendarios DGI/BPS como datos editables por año, con corrimiento por feriados.
- Arreglar `TODAY` y "Precargar año".
- Revisión de un contador sobre las reglas marcadas A VERIFICAR.

**Fase 3 — lanzamiento:** términos, privacidad, contrato de encargado, inscripción URCDP, precios, landing alineada con lo que el producto hace, soporte.
