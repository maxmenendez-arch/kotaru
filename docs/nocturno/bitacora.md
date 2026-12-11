# Bitácora de las pasadas nocturnas

Cada pasada añade su entrada al final. Plantilla en `PROCEDIMIENTO.md`.

## 2026-12-10 19:40 (La Habana) · Arranque · hecho

- Qué se hizo: monorepo (API NestJS con salud y migraciones, web y panel estáticos, configuración), plan de la fase 1, decisiones D-01 a D-13, arquitectura, cola de 51 trabajos, empaquetado con sha256, compose del VPS con secretos generados en el propio VPS, DNS de enfermera24.com y panel al VPS de vigía, reenvío en el Caddy de vigía y primer despliegue. Tarea programada «enfermera24 · Construcción nocturna» creada (cada hora de 23:07 a 7:07).
- Pruebas: 11 en verde (configuración; API: salud, OpenAPI, entorno y migraciones contra Postgres local).
- Desplegado: 20261210-2157-99436a8, sana (api, db y redis healthy; /api/v1/salud ok en piloto).
- Decisiones nuevas: D-01 a D-13.
- Pendiente para la siguiente pasada: F0-01 (calidad del monorepo y CI).

## 2026-12-10 21:01 (La Habana) · F0-01 · hecho (sesión de la tarde)

- Qué se hizo: ESLint (typescript-eslint, react-hooks) y Prettier en todo el monorepo; `pnpm verificar` (formato, lint, build, tipos y pruebas con Postgres local); CI en GitHub Actions solo para la rama enfermera24 con PostGIS como servicio. TypeScript 6 (D-19).
- Pruebas: 11 en verde.
- Desplegado: no (sin cambios de ejecución).
- Decisiones nuevas: D-19.

## 2026-12-10 21:10 (La Habana) · F1-12, F1-13, F1-14 · hecho (sesión de la tarde)

- Qué se hizo: paquete puro `@e24/asignacion`: los 9 filtros obligatorios con todos los motivos de descarte; orden por turno justo (horas en 30 días incluidos turnos futuros, última asignación, distancia, sorteo con semilla registrada); mediana para nuevos; modo proporcional; favorito primero; exclusiones; ciclo de rechazo; resultado serializable para `registro_asignacion`; informe de equidad con alertas; simulador.
- Pruebas: 42 del motor en verde. Simulación 1.000 solicitudes / 50 prestadores: diferencia ≤ 13 % en 5 semillas (meta 15 %).
- Desplegado: no (el motor se conecta a la API en F1-15).
- Decisiones nuevas: D-14 a D-18.
- Pendiente: F1-15 conectará el motor a la base de datos, BullMQ y la prueba de concurrencia.

## 2026-12-10 21:12 (La Habana) · F0-04 · hecho (sesión de la tarde)

- Qué se hizo: migración `0002_zonas.sql` (16 provincias, La Habana activa, sus 15 municipios); paquete `@e24/esquemas` con dirección cubana, lugar de servicio (domicilio u hospital con sala y cama), formato de dirección cubano y teléfonos normalizados (+53 y extranjeros). Prueba que la migración coincide con las listas del paquete.
- Pruebas: 16 de esquemas y 7 de la API en verde.
- Desplegado: con el siguiente despliegue.
- Decisiones nuevas: ninguna.

## 2026-12-10 21:15 (La Habana) · F1-04 y F1-01 · hecho (sesión de la tarde)

- Qué se hizo: cifrado por campo con sobre (clave de datos por valor envuelta con la clave maestra, contexto como dato asociado, rotación sin descifrar); identidad: migración `0003_identidad.sql`, `POST /api/v1/auth/codigo` y `POST /api/v1/auth/verificar` con código de 6 dígitos solo guardado como HMAC, caducidad 10 min, 5 intentos, 3 códigos por destino cada 15 min, misma respuesta exista o no la cuenta; notificador simulado que enmascara el destino y nunca registra el código.
- Pruebas: API 25 en verde (cifrado 8, identidad 10 con Postgres).
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.
- Pendiente: F1-02 (tokens de 15 min, renovación rotativa, roles). Mientras no haya proveedor de SMS, el piloto no puede entregar códigos reales.

## 2026-12-10 21:18 (La Habana) · F1-02 · hecho (sesión de la tarde)

- Qué se hizo: token de acceso JWT HS256 de 15 min (verificación estricta: algoritmo fijo, emisor, audiencia, caducidad); tokens de renovación rotativos guardados solo como hash, por familia, con detección de reutilización que revoca la sesión entera; cerrar sesión y revocar todas; guardia global cerrada por defecto con @Publico, @Autenticado y @Roles; `GET /api/v1/yo`. Migración `0004_sesiones.sql`.
- Pruebas: API 36 en verde (pruebas con Postgres en serie para no pisarse).
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-20.

## 2026-12-10 21:21 (La Habana) · F0-02 · hecho (sesión de la tarde)

- Qué se hizo: paquete `@e24/textos` (español de Cuba e inglés con la misma estructura obligada por tipo), `t()` con claves comprobadas al compilar, marca y empresa desde la configuración, elección de idioma del navegador y mensajes para cada código de error de la API. Web y panel migrados.
- Pruebas: 5 de textos en verde; web 71 KB comprimidos.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.

## 2026-12-10 21:23 (La Habana) · F1-06 · hecho (sesión de la tarde)

- Qué se hizo: configuración editable sin desplegar (reglas de negocio, tasa CUP manual y feature flags), cada clave con su esquema; siembra de valores iniciales al arrancar; cambios con control de versión y auditoría; endpoint público con flags y tasa.
- Pruebas: API 45 en verde.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna (la tasa sigue D-09).

## 2026-12-10 21:26 (La Habana) · F1-07 · hecho (sesión de la tarde)

- Qué se hizo: catálogo con base legal y autorización por servicio; la base de datos impide activar sin base legal y la API además exige que la autorización no esté vencida; los dos servicios autorizados se sembraron inactivos hasta que Max registre sus autorizaciones en el panel; catálogo público solo con lo activo y vigente; aviso de autorizaciones por vencer; auditoría de cada cambio. El motor acepta varias certificaciones por servicio (cuidado: escuela de cuidadores o enfermería).
- Pruebas: API 53 y motor 43 en verde.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.
- Necesita a Max: registrar la base legal y el vencimiento de cada autorización (panel, F1-33) para activar los servicios.

## 2026-12-10 21:29 (La Habana) · F1-05 · hecho (sesión de la tarde)

- Qué se hizo: clientes, pacientes y familiares observadores (migración 0006). Datos de salud y contacto de emergencia cifrados por campo; consentimiento del responsable; acceso por relación con lectura auditada; invitación de familiares por teléfono o email que pasan a observadores sin ver la ficha de salud.
- Pruebas: API 60 en verde.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.
- Pendiente: F1-11 debe rellenar `prestadorTieneTurnoActivo` cuando existan los turnos.

## 2026-12-10 21:35 (La Habana) · F1-03 · hecho (sesión de la tarde)

- Qué se hizo: doble factor TOTP (compatible con Google Authenticator, Aegis, FreeOTP) obligatorio para el personal: sin él, los roles del panel responden `requiere_2fa`. Secreto cifrado por campo, códigos de recuperación de un solo uso, bloqueo tras 5 fallos, sesiones del personal de 12 h. Migración 0007.
- Pruebas: API 68 en verde (incluye los vectores del RFC 6238).
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.
- Nuevo trabajo en la cola: F1-03b (contraseña opcional con Argon2id).

## 2026-12-10 22:49 (La Habana) · F1-08 · hecho (sesión de la tarde)

- Qué se hizo: paquete `@e24/precios` (precio cerrado y cancelación, compartido por la API y la web), feriados de Cuba, conversión a hora de La Habana sin desfase fijo. Detectado que Cuba sigue en UTC-4 hasta noviembre de 2027: la tarea nocturna pasa a programarse en UTC (D-23).
- Pruebas: 18 de precios en verde.
- Desplegado: no (paquete puro; F1-03 publicado como 20261211-0136-8935085 pero sin reiniciar: el conector de Hostinger se desconectó).
- Decisiones nuevas: D-21, D-22, D-23.
- Necesita a Max: reconectar el conector de Hostinger en Claude; fijar las tarifas reales.

## 2026-12-10 22:55 (La Habana) · F1-09 · hecho (sesión de la tarde)

- Qué se hizo: alta y verificación de prestadores (migración 0008): solicitud, código de conducta, documentos cifrados con enlace firmado de 5 minutos, revisión con certificaciones, antecedentes penales que solo dejan sí/no y fecha, aprobación con lista de requisitos y rol `prestador`, reverificación anual, suspensión por coordinación, todo auditado.
- Pruebas: API 77 en verde.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-24.
- Pendiente: análisis antivirus de archivos y borrado a los 30 días de los documentos de candidatos rechazados (retención, pendiente de validación legal).

## 2026-12-10 22:59 (La Habana) · F1-10 · hecho (sesión de la tarde)

- Qué se hizo: disponibilidad semanal en hora local con bloqueos y extras (migración 0009); expansión a ventanas reales en el motor con casos de medianoche, 24 h y cambio de semana; endpoints del prestador; horas declaradas para el modo proporcional. Hora de La Habana centralizada en `@e24/config`. Los paquetes ahora publican tipos empaquetados (tsup) para que la API los vea bien.
- Pruebas: motor 51, API 80 en verde.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.

## 2026-12-10 23:04 (La Habana) · F1-11 · hecho (sesión de la tarde)

- Qué se hizo: solicitudes y turnos con máquina de estados explícita y registro de cada transición (migración 0010); precio cerrado al crear y cotización sin sesión; urgencia automática; reglas de efectivo que explican por qué no; cancelación con la política y compensación al prestador; transiciones manuales de la coordinación con motivo; acceso del prestador a la ficha de salud solo con turno activo.
- Pruebas: API 94 en verde.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-25.
- Siguiente: F1-15 (oferta secuencial con el motor y concurrencia) y F1-17 (pagos).

## 2026-12-10 23:14 (La Habana) · F1-15 · hecho (sesión de la tarde)

- Qué se hizo: oferta secuencial conectada al motor (migración 0011): una oferta pendiente por turno, explicación completa de cada evaluación, tiempo límite, rechazo que pasa al siguiente, vencimiento, escalado a la coordinación, asignación manual auditada, continuidad en planes. Endpoints `/ofertas` para el prestador (sin dirección hasta aceptar) y `/solicitudes/:id/asignacion` para el panel. El worker corre el paso de asignación cada minuto.
- Pruebas: API 101 en verde, incluidas las de concurrencia (100 aceptaciones simultáneas → una sola asignación).
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-26.

## 2026-12-10 23:19 (La Habana) · F0-03 · hecho (sesión de la tarde)

- Qué se hizo: paquete `@e24/ui` con tokens, hoja de estilos generada desde ellos y siete componentes (botón, enlace-botón, campo, selector, tarjeta, aviso, paso a paso, pantalla de una decisión). La web y el panel ya lo usan.
- Pruebas: 38 en el paquete; contraste AA comprobado para cada par de colores de la hoja.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.

## 2026-12-10 23:25 (La Habana) · F1-16 · hecho (sesión de la tarde)

- Qué se hizo: planes de 7, 15 y 30 días con continuidad y rotación; aceptar un plan entero; «Volver a pedir a [nombre]».
- Pruebas: plan de 15 días asignado completo sin superar el máximo semanal; plan de 24 h/día cubierto en rotación sin bloques seguidos; favorito no válido rechazado.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-27.

## 2026-12-10 23:30 (La Habana) · F0-05 · hecho (sesión de la tarde)

- Qué se hizo: página privada `/diagnostico` que prueba desde el teléfono cada dependencia (API, velocidad, GitHub, TropiPay, mapas, push, SMS) y guarda el resultado; resumen en `GET /api/v1/diagnostico`; plantilla `docs/CONECTIVIDAD-CUBA.md`.
- Pruebas: 4 de API (guardado sin IP en claro, validación, límite por hora, acceso del panel).
- Desplegado: ver despliegues.md.
- Necesita a Max: abrir enfermera24.com/diagnostico desde Cuba con datos móviles y con Wi-Fi.

## 2026-12-10 23:33 (La Habana) · F0-06 · hecho (sesión de la tarde)

- Qué se hizo: prototipo navegable en `/prototipo` (familia y prestador) con datos ficticios y una decisión por pantalla.
- Pruebas: 23 en la web (guion y marcado); recorrido de principio a fin con Playwright en un teléfono de 360 px.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: ninguna.

## 2026-12-10 23:38 (La Habana) · F1-03b · hecho (sesión de la tarde)

- Qué se hizo: contraseña opcional con Argon2id (fijar con código reciente, quitar, entrar con contraseña y límite de intentos).
- Pruebas: 6 nuevas (hash y parámetros, entrada, destino propio y contraseñas débiles, bloqueo, 2FA del personal, quitar).
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-28.

## 2026-12-10 23:43 (La Habana) · F1-17 · hecho (sesión de la tarde)

- Qué se hizo: pagos con tarjeta detrás de la interfaz ProveedorPago, con pasarela simulada (sin dinero real) mientras llegan las claves de TropiPay.
- Pruebas: 10 nuevas (incluye «la redirección sola no paga» y «repetir una notificación no duplica el cobro»).
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-29.

## 2026-12-10 23:48 (La Habana) · F1-19 · hecho (sesión de la tarde)

- Qué se hizo: libro contable de doble entrada con saldos del prestador (disponible, retenido 48 h, deuda) y liquidación con compensación de la deuda de efectivo; los cobros con tarjeta ya se asientan.
- Pruebas: 4 nuevas, incluida una de propiedad que compara con un modelo tras cada operación; liquidaciones simultáneas pagan una vez.
- Desplegado: ver despliegues.md.
- Decisiones nuevas: D-30.

## 2026-12-10 23:56 (La Habana) · fin de la sesión de la tarde

- Hechos en la sesión: 25 de 52 trabajos. En línea y sana: 20261211-0349-1d204a7.
- Se suelta el bloqueo: la pasada de las 00:07 sigue con la cola (siguiente según cola.mjs: F1-18, adaptador de TropiPay en sandbox).

## 2026-12-11 00:03 (La Habana) · cambio de la contraseña de la vista previa (a petición de Max)

- La contraseña la eligió Max; está solo en las variables de entorno del proyecto en hPanel (`E24_VISTA_CONTRASENA`), no en el repo. Proyecto vuelto a crear desde a006708: todos los contenedores en marcha, API sana (1d204a7), datos conservados.

## 2026-12-11 00:34 (La Habana) · F1-18 · bloqueado (falta lo de Max)

- Qué se hizo: adaptador `ProveedorPagoTropiPay` (API v3 de doc.tropipay.com) detrás de `ProveedorPago`: token `client_credentials` con caché, enlace de pago (`POST /paymentcards`) en USD y centavos con nuestra referencia, verificación de `signaturev2` en tiempo constante y resultado confirmado siempre por consulta de servidor a servidor (movimientos con nuestra referencia). Firma inválida → 401 sin tocar base ni pasarela; «OK» aún sin confirmar → 503 para que TropiPay reintente. Entorno `E24_PAGOS_PROVEEDOR=tropipay` y `E24_TROPIPAY_*` (producción solo con `E24_ENTORNO=produccion`). Lista de credenciales y cómo darlas en `docs/DESPLIEGUE.md`.
- Pruebas: 312 en verde (antes 287); 25 nuevas del adaptador, todas sin red, con respuestas grabadas sintéticas en `services/api/test/grabaciones/tropipay.json`.
- Desplegado: 20261211-0424-f033f3e (`api` healthy y registro «API 20261211-0424-f033f3e (piloto) escuchando»; la comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión porque su red no alcanza enfermera24.com). Sigue con la pasarela simulada hasta que haya claves.
- Decisiones nuevas: D-31.
- Pendiente para la siguiente pasada: nada de F1-18 hasta que Max ponga las claves de sandbox en hPanel. Entonces: variables al compose (recortar comentarios para no pasar de 8.192 caracteres), recrear el proyecto, pago de prueba con las tarjetas de prueba, grabar respuestas reales y validar lo pendiente de D-31 (importe bruto o neto en movimientos, filtro por referencia, `scope` del token). Mientras tanto la cola sigue con F1-20.

## 2026-12-11 00:55 (La Habana) · F1-29 · hecho (sesión con Max, fuera de turno)

- Por qué este y no F1-20: Max miraba el sitio y veía «Esta parte se está construyendo»; se adelantó la primera parte de la web app de cliente, que ya tenía sus dependencias hechas (F0-03, F1-05).
- Qué se hizo: `/app` en un fragmento aparte con entrar con código, idioma (es/en), ahorro de datos, personas cuidadas (alta con datos de salud que cifra la API) e invitaciones a familiares observadores, y aceptar invitaciones recibidas. Service worker (la API nunca se cachea). El build mide la primera carga y falla por encima de 300 KB (hoy 73,9 KB). Para probar sin SMS: un email inventado de `@demo.enfermera24.com` muestra el código en pantalla (D-32; nunca con teléfonos o emails reales ni en producción). Arreglo encontrado al probar: la app creaba un cliente de la API en cada render y perdía la sesión.
- Pruebas: 322 en verde (antes 312): 8 nuevas en la web (presupuesto, cliente de la API, pantallas) y 2 en la API (D-32); recorrido con Playwright a 360 px con letra al 100 % y al 200 % sin desbordes (`scripts/recorrido-app-movil.mjs`).
- Desplegado: 20261211-0453-8a2af5b (`api` healthy, registro «API 20261211-0453-8a2af5b (piloto) escuchando», worker actualizado).
- Decisiones nuevas: D-32, D-33.
- Pendiente para la siguiente pasada: seguir la cola (F1-20). F1-30 (pedir y pagar) ya puede ir cuando toque.

## 2026-12-11 01:34 (La Habana) · F1-20 · hecho

- Qué se hizo: comisión decreciente por fidelidad (20 % general, 15 % desde el cuarto turno completado con el mismo cliente, 12 % en planes; siempre la menor) en `@e24/precios`, con el precio de un plan repartido entre sus turnos sin perder centavos. Reglas de efectivo configurables sin desplegar: se añaden `efectivo.monedas` (USD, o CUP a la tasa del día; sin tasa, solo USD) y `efectivo.pierdeTrasIncumplimiento` (migración 0016 las añade a la configuración ya sembrada). La cotización devuelve `formasPago` (tarjeta primero; efectivo solo si aplica y, si no, motivo y cifras para explicarlo en una línea; textos es/en en `pago.sinEfectivo`); `POST /solicitudes/formas-pago` hace lo mismo con las reglas del cliente (nuevo → llamada; cancelación tardía en efectivo con cargo → pierde el efectivo). Cobro en efectivo: `POST /turnos/:id/efectivo` (prestador), `GET` y `POST /turnos/:id/efectivo/respuesta` (cliente o coordinación, auditada); conforme → deuda de comisión en el libro en la misma transacción; no conforme → disputa sin deuda. `GET /efectivo/pendientes` para que la coordinación llame y `GET /prestadores/yo/saldo` con deuda, límite y bloqueo. El motor ahora lee la deuda de efectivo del libro (la columna `prestador.deuda_efectivo_usd` nunca se actualizaba). Arreglo encontrado al probar: un ajuste contable a un prestador sin movimientos fallaba porque sus cuentas aún no existían.
- Pruebas: 341 en verde (antes 322): 8 de comisión y reglas de efectivo, 1 de textos, 9 de API (cotización con motivos, cambio de reglas en caliente, cliente nuevo, marcar y confirmar con 20 % y 15 %, plan al 12 %, disputa, límite de deuda, pérdida del efectivo) y 1 del motor (quien debe por encima del límite no recibe la oferta en efectivo; el registro lo explica).
- Desplegado: 20261211-0521-1595b4a (`api` healthy, «migraciones: 1 nuevas, 15 previas», «API 20261211-0521-1595b4a (piloto) escuchando», worker en marcha). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com).
- Decisiones nuevas: D-34, D-35.
- Pendiente para la siguiente pasada: seguir la cola (según prioridad.json: F1-30, pedir y pagar, que ya puede usar `formasPago` y los textos `pago.*`). El check-out (cuando llegue) debe llamar a `contabilidad.ganancia` con `EfectivoServicio.comisionDeTurno` en los turnos con tarjeta; el no presentado del cliente para la pérdida del efectivo llega con la ejecución del servicio.

## 2026-12-11 01:37 (La Habana) · F1-30 · hecho

- Qué se hizo: «Pedir un cuidado» en `/app` (botón general y uno en la tarjeta de cada persona cuidada). Cinco pantallas en el orden del prototipo —qué, para quién, cuándo, dónde, revisar y pagar— con el paso a la vista y una decisión por pantalla. Precio cerrado al instante desde «cuándo» (`/solicitudes/cotizar`; en el resumen, `/solicitudes/formas-pago` con las reglas de efectivo del cliente y su motivo si no aplica). El resumen muestra lo elegido, la preferencia de quién atiende, la forma de pago (tarjeta primero) y la política de cancelación en frases, que ahora devuelve la propia cotización (cambio pequeño en la API). Confirmar crea, confirma y, con tarjeta, va a la pasarela (simulada, con aviso); la vuelta `/app/pago/<id>` pregunta a la API y reintenta unas veces si aún está pendiente. «Tus solicitudes» con su estado en palabras y «Pagar ahora» si falta el pago con tarjeta. Textos es/en (`pedir.*`, `estados.*`, errores nuevos de la solicitud). La hora de inicio se convierte con `@e24/config` (Cuba sigue en UTC-4, D-23).
- Pruebas: 359 en verde (antes 341): 11 de la lógica del pedido (hora de Cuba, pantallas, cuerpos para la API, política, ruta de vuelta), 7 de pantallas y 1 de API (la cotización trae la política). Criterio de aceptación: `scripts/recorrido-pedir-3g.mjs` (teléfono de 360 px, «3G lenta» de Chrome: 400 kbit/s y 2 s de ida y vuelta también para la API simulada, 4 s de lectura por pantalla y tecleo lento) llega a la pasarela en 48,6 s (límite 180 s), sin desbordes y con las llamadas en orden (crear → confirmar → pago).
- Desplegado: ver despliegues.md.
- Desplegado: 20261211-0548-65f8c1f (`api` healthy, «migraciones: 0 nuevas, 16 previas», «API 20261211-0548-65f8c1f (piloto) escuchando», worker actualizado; unos errores de conexión a Redis solo durante el reinicio). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio varios 500 pasajeros; reintentar bastó.
- Decisiones nuevas: D-36.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante en la app: requisitos especiales y «Volver a pedir a [nombre]» en el pedido (la API ya los admite), y el detalle de una solicitud con su historial.

## 2026-12-11 02:11 (La Habana) · F1-32 · hecho

- Qué se hizo: panel de operaciones 1 en `panel.enfermera24.com`. Entrada del personal con código de un solo uso y doble factor (código TOTP o de recuperación; la primera vez, configuración con clave y enlace `otpauth://` y los códigos de recuperación una sola vez); quien no es personal ve que no tiene acceso y se le cierra la sesión. API nueva `/panel/*` (todo con rol del personal y sesión con 2FA, si no 403 `requiere_2fa`): `GET /panel/monitor` (sin asignar, sin confirmar en las próximas 24 h, check-in tardío de más de 15 min con sus minutos, llamadas pendientes de efectivo de cliente nuevo; incidencias marcadas «llegan con F1-28»), `GET /panel/cola` (activas o un estado, urgentes primero y por inicio, con turnos sin asignar de los planes), `GET /panel/clientes?destino=` (cliente por teléfono o email con sus personas cuidadas, sin datos de salud) y `POST /panel/solicitudes` (solo coordinación: alta por teléfono con motivo obligatorio, reglas del cliente, historial «creada por teléfono» con el coordinador, auditoría; en efectivo pasa a buscar, con tarjeta queda pendiente de pago para «Pagar ahora» en la app). En la web del panel: pestañas Monitor (se refresca cada 20 s con la pestaña visible), Cola (filtro por estado) y Alta por teléfono (solo coordinación). Textos es/en (`panel.*`). Arreglo de paso: error de lint pendiente en `scripts/recorrido-pedir-3g.mjs` (`window` → `globalThis`).
- Pruebas: 372 en verde (antes 359): 4 de API (criterio «solo personal con 2FA entra»: sin sesión 401, cliente y prestador 403, coordinador sin 2FA 403 `requiere_2fa`, con 2FA 200; soporte ve pero no da de alta; búsqueda de cliente; alta por teléfono con historial y auditoría; monitor con tardío, margen de 15 min, sin confirmar y llamadas) y 9 del panel (paso tras entrar, visibilidad por rol y 2FA, pestañas, hora de Cuba, vistas del monitor y la cola, cuerpo del alta y lo que falta). Recorrido con Playwright a 360 px con letra al 100 % y al 200 %: sin desbordes tras ajustar el formulario de búsqueda (la tabla de la cola se desplaza dentro de su caja).
- Desplegado: 20261211-0621-a8adae7 (`api` healthy, «migraciones: 0 nuevas, 16 previas», «API 20261211-0621-a8adae7 (piloto) escuchando», worker actualizado). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio dos 500 pasajeros; reintentar bastó.
- Decisiones nuevas: D-37.
- Pendiente para la siguiente pasada: seguir la cola (prioridad: F1-33, panel 2). Para más adelante en el panel: alta por teléfono de clientes nuevos (necesita el SMS real), enlazar cada fila al detalle de la solicitud (`GET /solicitudes/:id` ya lo admite para el personal) y a la explicación de la asignación (F1-33).

## 2026-12-11 02:37 (La Habana) · F1-33 · parcial

- Qué se hizo: panel de operaciones 2, primera parte. Pestaña «Asignación» (coordinación y administración; también desde cada fila de la cola con el botón «Asignación»): por cada turno, si está asignado (y si fue a mano), el escalado con su motivo, la última evaluación del motor (modo, mediana, semilla), los candidatos en orden con índice, horas en la ventana, favorito, nuevo con mediana, turno consumido y distancia, los descartados con sus motivos en palabras (es/en) y las ofertas con su respuesta. En turnos sin asignar, solo la coordinación ve «Asignar a mano»: elige entre el orden del motor, quien recibió ofertas y los descartados, y el motivo es obligatorio (5 a 500 caracteres): sin él el panel no envía nada y la API responde 400. `GET /solicitudes/:id/asignacion` devuelve ahora también los nombres de las personas. Pestaña «Configuración» (coordinación, finanzas y administración; solo la administración cambia): tasa CUP con su campo (vacío = sin tasa), feature flags con interruptor y el resto de reglas como JSON validado por la API con la versión leída (409 si alguien cambió antes). Textos es/en (`panel.*`, `panel.descarte.*`).
- Pruebas: 379 en verde (antes 372): criterio «asignación manual sin motivo imposible» en la API (sin motivo, vacío, espacios o 2 caracteres → 400, el turno sigue sin asignar y no hay auditoría; con motivo → asignado y auditado) y en el panel (lógica, roles, elegibles, vista de la explicación en es/en, formulario con el motivo obligatorio, tasa). Recorrido nuevo `scripts/recorrido-panel2.mjs` a 360 px con letra al 100 % y al 200 % con la API simulada: sin motivo no se envía nada, con motivo el cuerpo es el esperado, sin desbordes (arreglado un `<select>` con nombres largos que ensanchaba la página al 200 %).
- Desplegado: 20261211-0646-7e0053d (`api` healthy, «migraciones: 0 nuevas, 16 previas», «API 20261211-0646-7e0053d (piloto) escuchando», «worker 20261211-0646-7e0053d en marcha»; errores de DNS de Redis solo durante el reinicio). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio dos 500 pasajeros; reintentar bastó.
- Decisiones nuevas: D-38.
- Pendiente para la siguiente pasada (F1-33 sigue en la cola como parcial): pestañas «Verificación» (cola `GET /verificacion/cola`, por vencer `GET /verificacion/por-vencer`, expediente `GET /prestadores/:id`, ver documento con `GET /documentos/:id/enlace`, revisar documento `POST /documentos/:id/revision` con vencimiento, cambiar estado `POST /prestadores/:id/estado` con motivo) y «Catálogo» (`GET /catalogo/todos`, `PUT /catalogo/:codigo`, activar o desactivar; no se activa sin base legal; `GET /catalogo/por-vencer`). Toda la API ya existe; falta solo el panel, sus textos y pruebas, y ampliar el recorrido.

## 2026-12-11 03:20 (La Habana) · F1-33 · hecho

- Qué se hizo: panel 2 completo. Pestaña «Verificación» (verificación y coordinación): candidatos por revisar con sus documentos pendientes, lo que vence en 30 días (documentos y reverificación anual) y el expediente (datos, código de conducta, antecedentes, entrevista y prueba, documentos). Cada documento se abre por enlace firmado de 5 minutos (auditado); solo quien verifica lo aprueba o rechaza, con nota y vencimiento opcionales. Cambio de estado con motivo obligatorio y casillas de entrevista y prueba superadas; estados según el rol; `faltan_requisitos` explicado en una línea. Pestaña «Catálogo» (coordinación y administración; solo la administración cambia): estado, base legal y autorización de cada servicio, «pendiente de validación legal» si falta la base legal, «Activar» desactivado sin base legal o con la autorización vencida, aviso de autorizaciones que vencen en 30 días. Textos es/en (`panel.*`, `panel.estadoPrestador.*`).
- Pruebas: 389 en verde (antes 379): 10 nuevas en el panel (roles de verificación y catálogo, estados permitidos, cambio de estado sin motivo no se envía, revisión con fecha válida, expediente para verificador y coordinador, base legal obligatoria para activar, cuerpo del `PUT`, ficha en solo lectura). `scripts/recorrido-panel2.mjs` ampliado: a 360 px con letra al 100 % y al 200 %, el cambio de estado sin motivo no envía nada y con motivo envía el cuerpo esperado; en el catálogo, «Activar» está desactivado sin base legal; sin desbordes.
- Desplegado: 20261211-0719-7395365 (`api` healthy, «migraciones: 0 nuevas, 16 previas», «API 20261211-0719-7395365 (piloto) escuchando», «worker 20261211-0719-7395365 en marcha»; db, redis y web en marcha). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio cuatro 500 pasajeros antes del reinicio; reintentar bastó.
- Decisiones nuevas: D-39.
- Pendiente para la siguiente pasada: seguir la cola (prioridad: F1-35, app del prestador 1). Para más adelante en el panel: crear servicios nuevos y editar nombres y modalidades del catálogo (hoy por la API), y enlazar el detalle de cada solicitud desde la cola.

## 2026-12-11 03:37 (La Habana) · F1-35 · parcial

- Qué se hizo: `apps/mobile-prestador` con Expo SDK 58 (React Native 0.88.2, React 19.3.0, react-native-web; versiones que fija Expo). Entrar con código (teléfono o email; con una dirección `@demo.enfermera24.com` el código se ve en pantalla, D-32), idioma es/en según el teléfono y con botón, sistema de diseño propio (`src/tema.ts`: letra de 18 a 28 px, alto contraste, objetivos de 48 px). Token de renovación en `expo-secure-store` (Keystore/Keychain); en el simulador web solo en memoria (D-40). Ofertas (`GET /ofertas`, cada 30 s) con cuenta atrás por segundo, resaltada en los últimos 2 minutos, urgentes delante en empate, sin dirección hasta aceptar; «Aceptar» y «Rechazar» con el motivo de la lista de la API (textos `prestador.motivos.*`). Agenda agrupada por día de La Habana (Hoy, Mañana, fecha) con la franja y la dirección si la hay; pide `GET /prestadores/yo/agenda` y, si la API responde 404, dice «La agenda se está construyendo». Pestañas en columna en pantallas de menos de 260 px. Textos es/en nuevos en `prestador.*`.
- Pruebas: 398 en verde (antes 389): 9 nuevas en la app (cuenta atrás, orden de ofertas, agenda por día con un turno a las 23:30 de La Habana que en UTC ya es mañana, almacén tolerante a fallos, renovación al abrir la app, cierre de sesión si la renovación ya no vale, sin red). Criterio de aceptación: `scripts/recorrido-prestador-web.mjs` contra `expo start --web` a 360 px y al 200 % (180 px): entra con el código demo, la cuenta atrás baja, rechazar envía `{"motivo":"distancia"}`, la agenda agrupa por día, sin desbordes y sin errores en la consola. `expo export --platform web` también compila (452 KB).
- Desplegado: no (la app no corre en el VPS y los textos nuevos no cambian la web ni el panel).
- Decisiones nuevas: D-40.
- Pendiente para la siguiente pasada (F1-35 sigue en la cola como parcial): en la API, `GET /prestadores/yo/agenda` (rol prestador; turnos `asignado`, `confirmado` y `en_curso` de los próximos 14 días con `id, inicio, fin, servicio, estado, municipio` y `direccion` solo de los aceptados), con su prueba; desplegar y volver a pasar el recorrido. Notas: con `CI=1`, Metro no vigila los archivos; tras cambiar código hay que parar el servidor (`pgrep -f "start --web --port 8099"`) y borrar `/tmp/metro-cache` y `/tmp/metro-file-map-expo-*`, si no sirve el paquete viejo. La compilación del APK espera la cuenta de Expo de Max.

## 2026-12-11 04:11 (La Habana) · F1-35 · hecho

- Qué se hizo: lo que faltaba de la app del prestador 1. En la API, `GET /prestadores/yo/agenda` (rol prestador): sus turnos `asignado`, `confirmado` y `en_curso` que aún no terminan y empiezan en los próximos 14 días, en orden, con la dirección en una línea (solo hay turnos suyos, por oferta aceptada o asignación de la coordinación) y el nombre del servicio del catálogo por idioma (`servicioNombre`). En la app, la agenda muestra ese nombre en el idioma elegido (si falta, el código).
- Pruebas: 400 en verde (antes 398): 1 de API (agenda con dirección y nombre; fuera lo que empieza en más de 14 días, lo terminado y lo cancelado; dentro lo que está en curso; otra prestadora no ve turnos ajenos; cliente 403, sin sesión 401) y 1 de la app (nombre del servicio por idioma). `pnpm verificar` en verde (de paso, Prettier en `docs/nocturno/cola.json`). Criterio de aceptación repetido: `scripts/recorrido-prestador-web.mjs` contra `expo start --web` a 360 px y al 200 %: todo «ok», también «la agenda muestra el nombre del servicio».
- Desplegado: 20261211-0816-e54e0b8 (`api` healthy, «migraciones: 0 nuevas, 16 previas», «API 20261211-0816-e54e0b8 (piloto) escuchando», «worker 20261211-0816-e54e0b8 en marcha»; db, redis y web en marcha). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio tres 500 pasajeros tras el reinicio; reintentar bastó.
- Decisiones nuevas: D-41.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante en la app: aceptar planes enteros (`POST /ofertas/plan/:solicitudId/aceptar`), check-in y check-out cuando llegue la ejecución del servicio, y el APK cuando Max dé la cuenta de Expo.

## 2026-12-11 04:37 (La Habana) · F1-21 · hecho

- Qué se hizo: cancelaciones y reembolsos. Al cancelar (`POST /solicitudes/:id/cancelar`) una solicitud con tarjeta ya cobrada, en la misma transacción se devuelve lo que diga la política (registro en la tabla nueva `reembolso`, origen `cancelacion`, y asiento de reembolso) y lo retenido sale de los anticipos en un asiento nuevo `cancelacion`: la mitad compensa a quien tenía el primer turno (disponible en el acto) y el resto es de la plataforma; sin nadie asignado, todo para la plataforma. Devolución total → pago `reembolsado`. Reembolsos manuales en `/reembolsos` (personal con 2FA): `POST /reembolsos` (soporte, coordinación, finanzas, administración; total o parcial, nunca más de lo que queda por devolver), `POST /reembolsos/:id/aprobar` y `/rechazar` (finanzas o administración, con nota) y `GET /reembolsos?estado=&solicitudId=`. Umbral nuevo en la configuración `reembolsos.umbralDobleAprobacionUsd` (marcador 30 USD): por encima, el reembolso queda `pendiente_aprobacion` sin mover dinero y solo lo ejecuta otra persona (403 `aprobacion_de_otra_persona`; además un CHECK en la base). Si el servicio ya se pagó al prestador, lo asume la plataforma (`ajustes`). Todo auditado. Migración 0017.
- Pruebas: 406 en verde (antes 400): 1 del umbral y 5 de API: criterio «tres franjas» (más de 24 h: se devuelve todo, pago reembolsado, nada al prestador; entre 24 y 3 h: 50 % retenido, la mitad a la enfermera y el resto a comisiones, repetir no duplica; menos de 3 h: sin reembolso, la mitad a la enfermera) con los anticipos de cada solicitud cuadrando a cero; sin nadie asignado, todo a la plataforma; criterio «doble aprobación sobre el umbral» (hasta 30 USD en el acto; por encima pendiente sin asiento; soporte no aprueba, quien pidió tampoco, otra persona de finanzas sí; rechazo sin dinero; no más de lo cobrado; CHECK de la base; auditoría y lista). `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-0844-642c90f (`api` healthy, «migraciones: 1 nuevas, 16 previas», «API 20261211-0844-642c90f (piloto) escuchando», «worker 20261211-0844-642c90f en marcha»; db, redis y web en marcha; errores de conexión a Redis solo durante el reinicio). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio un 500 pasajero al leer el registro; reintentar bastó.
- Decisiones nuevas: D-42.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: pestaña de reembolsos en el panel (pedir, aprobar, rechazar; la API ya existe), cancelación por la plataforma o por el prestador con devolución íntegra, la orden de devolución a TropiPay (hoy solo hay asiento; confirmar su API de devoluciones con la sandbox) y el paso automático a `reembolsada`.

## 2026-12-11 05:07 (La Habana) · F1-22 · hecho

- Qué se hizo: conciliación y liquidaciones. Conciliación diaria (`ConciliacionServicio`, migración 0018): el worker, cada día a las 4:00 de La Habana, revisa los pagos del día anterior en la pasarela en uso, consulta cada uno de servidor a servidor y lo compara con nuestro registro y con el asiento de cobro (diferencias de estado, importe, sin asiento, importe del asiento y consulta fallida); guarda el resultado en `conciliacion` y `conciliacion_diferencia` y, con diferencias, deja una alerta en `alerta_operaciones` y «ALERTA conciliación…» en el registro del worker. API para finanzas y administración: `GET /conciliaciones`, `GET /conciliaciones/alertas`, `POST /conciliaciones?fecha=`. Liquidación semanal asistida: `GET /liquidaciones/propuesta` y `POST /liquidaciones {prestadorId}` (clave semana + prestador, auditada). Comprobante `GET /liquidaciones/:id/comprobante` y certificado de ingresos `GET /liquidaciones/certificado?anio=` en PDF (es/en) con un generador propio sin dependencias y el pie «Pendiente de validación legal como justificante fiscal».
- Pruebas: 416 en verde (antes 406): criterio «diferencias de conciliación generan alerta» (cinco pagos del día: uno cuadra, cobrado aquí y pendiente allí, pendiente aquí y pagado allí, otro importe y sin asiento → 4 diferencias y una alerta; un pago de otro día no cuenta; repetir no duplica; un día vacío cuadra), comparación pura de cada tipo, día anterior de La Habana; criterio «comprobante PDF generado en prueba» (PDF válido con la tabla xref apuntando a cada objeto, dos páginas con 80 líneas, escapes; liquidación de 80 USD una sola vez por semana con su comprobante descargado por la enfermera y por finanzas, en es y en; otra prestadora 403; certificado de ingresos del año). `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-0921-ffe6cfe (`api` healthy, «migraciones: 1 nuevas, 17 previas», «API 20261211-0921-ffe6cfe (piloto) escuchando», «worker 20261211-0921-ffe6cfe en marcha»; db, redis y web en marcha; errores de conexión a Redis solo durante el reinicio). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio tres 500 pasajeros tras el reinicio; reintentar bastó. Antes se publicó 20261211-0917-e03ab04 (solo la conciliación) y se sustituyó sin desplegarla.
- Decisiones nuevas: D-43.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: pestañas de conciliación, alertas, liquidaciones y reembolsos en el panel (la API ya existe); descarga del comprobante y del certificado en la app del prestador; con las claves de TropiPay, conciliar con su listado de movimientos (comisiones incluidas) y mandar la orden de pago de la liquidación.

## 2026-12-11 05:37 (La Habana) · F1-23 · hecho

- Qué se hizo: notificaciones por dos canales (D-44). Outbox transaccional en la tabla `notificacion` (migración 0019): `NotificacionesServicio.encolar` inserta una fila por canal con el cliente de la transacción del cambio, única por aviso, usuario y canal. Eventos críticos (asignación, cambio, cancelación, emergencia) por push y SMS; el resto solo push. El worker entrega cada 10 s (`FOR UPDATE SKIP LOCKED`), resuelve el destino al enviar (teléfono, email o el último token de `dispositivo_push`; sin destino, `sin_destino`) y compone el texto en el idioma del usuario con las plantillas nuevas `avisos.*` de `@e24/textos` (es/en, fecha y hora de La Habana, sin datos de salud). Reintentos con espera creciente (15 s, 30 s, 60 s, 2 min, 4 min; tope 10 min); tras 6 intentos, `fallida` y «ALERTA notificaciones» en el registro del worker; el error guardado lleva el destino enmascarado. Registro de entregas (`creado_en` → `enviado_en`) y medición del objetivo «< 2 min en el 95 %»: `GET /notificaciones/metricas` y `GET /notificaciones/solicitud/:id` (coordinación, soporte, administración). `POST /yo/dispositivos` para que las apps registren su token push. Enganchados: asignación por oferta aceptada (al cliente, uno por solicitud y prestador), asignación manual (cliente y prestador) y cancelación del cliente (cada prestador con turnos pendientes).
- Pruebas: 423 en verde (antes 416): 7 nuevas en `notificaciones.test.ts` (criterio «un evento crítico sale por dos canales» con push y SMS entregados en inglés y sin duplicar al repetir; criterio «reintentos probados»: el SMS falla dos veces, respeta las esperas de 15 s y 30 s y sale al tercer intento mientras el push ya había salido, error sin el teléfono; agotados los 6 intentos queda `fallida`; sin teléfono `sin_destino`; métricas con y sin objetivo cumplido; si la transacción se deshace no queda aviso; reglas puras de canales, espera y plantillas), más comprobaciones en `reembolsos.test.ts` (la cancelación deja push y SMS para la enfermera) y `asignacion.test.ts` (la asignación manual avisa por los dos canales al cliente y a la prestadora). `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-0945-5be3fc0 (`api` healthy, «migraciones: 1 nuevas, 18 previas», «API 20261211-0945-5be3fc0 (piloto) escuchando», «worker 20261211-0945-5be3fc0 en marcha» con la tarea de notificaciones cada 10 s; db, redis y web en marcha; errores de conexión a Redis solo durante el reinicio). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com).
- Decisiones nuevas: D-44.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: proveedores reales de SMS y push (el SMS espera la cuenta de Max; push con Expo cuando esté la cuenta de Expo), registrar el token push desde la app del prestador y la del cliente, enganchar `cambio` (reprogramación) y `emergencia` (F1-28), y una tarjeta del objetivo de 2 min en el monitor del panel.

## 2026-12-11 06:11 (La Habana) · F1-24 · hecho

- Qué se hizo: confirmación previa y sustitución (D-45, migración 0020). Recordatorios al prestador según `operacion.recordatoriosHoras` (24 h y 3 h): el de 24 h pide confirmar (evento nuevo `recordatorio`, crítico: push y SMS, con la hora límite); el de 3 h solo recuerda a quien ya confirmó (push). Confirmación obligatoria hasta `operacion.confirmacionPreviaHoras` (3 h) con `POST /prestadores/yo/turnos/:id/confirmar`; aceptar ya dentro del límite cuenta como confirmación; la solicitud pasa a `confirmada` cuando no le quedan turnos sin persona ni sin confirmar. Sustitución por tres causas: sin confirmación (el worker, cada minuto, al llegar el límite y con 30 min desde el recordatorio), cancelación del prestador (`POST /prestadores/yo/turnos/:id/cancelar`, motivo de lista; enfermedad y emergencia justificadas) y no presentado (`POST /turnos/:id/no-presentado`, coordinación, solo con el turno empezado). En una transacción: registro `sustitucion` con plazo garantizado de 3 h, penalización (`penalizacion_prestador`) si no está justificada, compensación al cliente como saldo a favor (`credito_cliente`), turno de vuelta al motor con `sustitucion_desde`, solicitud a `buscando` (pasando por `no_presentado` cuando toca), avisos al cliente y a quien falló, auditoría. El motor corre en modo urgente (ofertas de 10 min), también con el turno ya empezado, nunca a quien falló, contando solo las ofertas de la sustitución; quien acepta la cubre y el cliente recibe su nombre. `GET /sustituciones?abiertas=1` para la coordinación. Configuración nueva `sustitucion` (compensación 20/10/10 %, puntos 3/1/2, margen 30 min; marcadores). Textos es/en `avisos.recordatorioConfirmar`, `recordatorioTurno`, `sustitucionCliente`, `sustitucionPrestador`.
- Pruebas: 429 en verde (antes 423): 6 nuevas en `sustitucion.test.ts`: criterio «flujo completo de sustitución» (recordatorio de 24 h una sola vez por push y SMS; sin confirmar al límite → sustitución con penalización de 1 punto y 10 % de saldo a favor; oferta urgente de 10 min a otra persona; vence y pasa a una tercera; la tercera acepta, cubre la sustitución, el cliente recibe su nombre, queda confirmada por aceptar dentro del límite y la solicitud `confirmada`); confirmar a tiempo (otra prestadora 403, repetir no falla), recordatorio de 3 h solo por push y sin sustitución; no presentado antes de empezar 409, después penaliza 3 puntos, compensa el 20 %, transiciones `no_presentado` → `buscando` → `ofertada` y oferta urgente con el turno empezado; dejar el turno por enfermedad no penaliza ni avisa a quien lo dejó, por motivo personal penaliza 2 puntos, motivo fuera de lista 400 y un turno ya ajeno 403; y reglas puras (plan de recordatorios, causas justificadas, compensación). `pnpm verificar` en verde.
- Desplegado: 20261211-1021-d7d6a74 (`api` healthy, «instalada la version 20261211-1021-d7d6a74», «migraciones: 1 nuevas, 19 previas», «API 20261211-1021-d7d6a74 (piloto) escuchando», «worker 20261211-1021-d7d6a74 en marcha»; db, redis y web en marcha). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio tres 500 pasajeros tras el reinicio; esperar 40 s y reintentar bastó.
- Decisiones nuevas: D-45.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: en la app del prestador, botones «Confirmar» y «No puedo ir» (la API ya existe) y registrar el token push; en el panel, tarjeta de sustituciones abiertas con su plazo (`GET /sustituciones?abiertas=1`), botón «No se presentó» y edición de `sustitucion.*`; usar el saldo a favor (`credito_cliente`) en el siguiente pago y asentarlo en el libro; usar los puntos de penalización en la revisión de cuenta y en el motor; marcar el no presentado automáticamente cuando exista el check-in (F1-25) y reembolso más crédito si la sustitución no se cubre en el plazo.

## 2026-12-11 05:37 (La Habana) · F1-25 · hecho

- Qué se hizo: check-in y check-out (D-46, migración 0021, módulo `services/api/src/ejecucion`). Código de 4 dígitos por turno: lo ve el cliente (`GET /turnos/:id/codigo-checkin`, se crea la primera vez) y la coordinación lo dicta o lo regenera (`?regenerar=1`); tras 5 códigos malos el turno queda bloqueado hasta regenerarlo. Check-in del prestador (`POST /prestadores/yo/turnos/:id/checkin`) con el código, ubicación opcional y la hora del teléfono si se hizo sin conexión (creíble: no más de 2 min en el futuro ni más de 2 h antes del inicio); turno a `en_curso`, solicitud a `en_curso` (transición nueva `asignada → en_curso`) y aviso push al cliente. Idempotencia de todo lo que llega del móvil con la cabecera `Idempotency-Key` en la tabla `operacion_movil` (en la misma transacción que el cambio; misma clave → misma respuesta; la clave en otra operación → 409; un fallo no guarda respuesta). El worker, cada minuto, marca los turnos con más de 15 min sin check-in: alerta `retraso_checkin` en `alerta_operaciones`, «ALERTA check-in» en su registro y aviso push al cliente, una sola vez; `GET /turnos/retrasos` para el monitor. Check-out (`POST /prestadores/yo/turnos/:id/checkout`) con resumen, horas reales (indicadas o desde el check-in) y «cobrado en efectivo»; turno `completado` y solicitud `completada` cuando no quedan turnos. Confirmación del check-out (`POST /turnos/:id/confirmar-checkout`) por el cliente, un familiar activo del paciente o la coordinación, con conformidad y comentario. Horas extra: las pide el cliente con el turno en curso (`POST /turnos/:id/horas-extra`, 30–480 min de 30 en 30, una pedida a la vez, precio proporcional al del turno) y el prestador las acepta o rechaza (`POST /prestadores/yo/horas-extra/:id/responder`, idempotente); quedan con cobro pendiente. Textos es/en nuevos: `avisos.checkinCliente`, `checkoutCliente`, `retrasoCliente`, `horasExtraPrestador`.
- Pruebas: 437 en verde (antes 429): 8 nuevas en `ejecucion.test.ts`: criterio «repetir un check-in sin conexión no lo duplica» (misma clave tres veces y otra clave: una sola transición a `en_curso`, un solo aviso, la hora del teléfono y la ubicación guardadas, sin alerta de retraso después); código (sin clave 400, otra prestadora 403, 5 fallos → bloqueado, el cliente no regenera, la coordinación sí y la misma clave fallida se reintenta); check-in de un turno aún `asignado`; alerta de retraso a los 20 min y no a los 10, una sola vez, con su alerta, aviso y lista (cliente 403); check-out de 540 min con confirmación de un familiar (observador ajeno 403), repetición idempotente, horas extra (45 min 400, 60 min con su precio, segunda pedida 409, otra prestadora 403, aceptar repetido idempotente, clave reutilizada en otra operación 409); y reglas puras. `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-1045-6256f46 (`api` healthy, «instalada la version 20261211-1045-6256f46», «migraciones: 1 nuevas, 20 previas», «API 20261211-1045-6256f46 (piloto) escuchando», «worker 20261211-1045-6256f46 en marcha»; db, redis y web en marcha; el worker viejo cayó al reiniciarse la base, como siempre, y arrancó el nuevo). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio un 500 pasajero al leer el registro; esperar 40 s y reintentar bastó.
- Decisiones nuevas: D-46.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: en la app del prestador, check-in con el código (con cola sin conexión y `Idempotency-Key` generada en el teléfono), check-out y responder horas extra; en la web del cliente, mostrar el código del turno, confirmar el check-out y pedir horas extra; en el panel, tarjeta de retrasos (`GET /turnos/retrasos`) y regenerar el código; cobrar las horas extra aceptadas (hoy `cobro = pendiente`); marcar el no presentado automáticamente pasado un tiempo sin check-in (hoy solo alerta) y cerrar la solicitud si nadie confirma el check-out.

## 2026-12-11 07:12 (La Habana) · F1-26 · hecho

- Qué se hizo: bitácora de cuidados (D-47, migración 0022, módulo `services/api/src/bitacora`). Diez plantillas por tipo (signos vitales, medicación según indicación médica con `indicadaPor` obligatorio, curas, alimentación, higiene, sueño, movilidad, ánimo, incidencias y notas) validadas con objetos estrictos. Entradas cifradas por campo. Sincronización por lotes desde el teléfono (`POST /prestadores/yo/bitacora`, hasta 100): cada entrada con su `idLocal`, única por autor; repetir devuelve `duplicada` con el mismo id y cada entrada sale por separado (`creada`, `duplicada`, `rechazada` con motivo); la hora del teléfono cuenta si es creíble. Solo escribe la prestadora del turno, en curso o hasta 72 h después del check-out. Lectura (`GET /pacientes/:id/bitacora?desde=&hasta=&solicitudId=&idioma=`) para el cliente, la familia observadora activa, el personal (auditado) y las prestadoras solo en sus solicitudes, siempre con el aviso «no da consejo médico ni prescribe». Exportación a PDF (`GET /pacientes/:id/bitacora/pdf`, es/en) con el aviso arriba y pie de confidencialidad. `GET /bitacora/plantillas` da a las apps los tipos, sus campos y el aviso.
- Pruebas: 445 en verde (antes 437): 8 nuevas en `bitacora.test.ts`: criterio «sincronizar dos veces la misma entrada no duplica» (lote de tres con una mala; al repetir, las dos buenas salen `duplicada` con el mismo id y la corregida entra; tres repeticiones concurrentes; 3 filas, todas cifradas y sin el nombre del medicamento en claro; hora del teléfono guardada; la familia la ve con el aviso y en inglés); escritura (prestadora ajena, cliente 403, turno sin empezar, inexistente, cerrado a las 72 h, recién terminado sí, lote vacío y clave corta 400); quién la ve (cliente, otro cliente 403, observador ajeno 403, prestadora que nunca atendió 403, otra prestadora solo su solicitud, coordinación todo con auditoría, filtro por solicitud); criterio «PDF exportado en prueba» (PDF válido con la tabla xref apuntando a cada objeto, título, paciente, aviso, medicación con quién la indicó, versión en inglés, cliente ajeno 403); plantillas; y reglas puras (plantillas, renglones, hora de La Habana, líneas del PDF). `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-1120-9fd9fd8 (`api` healthy, «instalada la version 20261211-1120-9fd9fd8», «migraciones: 1 nuevas, 21 previas», «API 20261211-1120-9fd9fd8 (piloto) escuchando», «worker 20261211-1120-9fd9fd8 en marcha»; db, redis y web en marcha; el worker viejo cayó al reiniciarse la base, como siempre). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio dos 500 pasajeros tras el reinicio; esperar 40 s y reintentar bastó.
- Decisiones nuevas: D-47.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: en la app del prestador, el formulario de cada plantilla (desde `GET /bitacora/plantillas`) con cola sin conexión e `idLocal` generado en el teléfono; en la web del cliente y de la familia, la vista de la bitácora con el aviso visible y el botón «Descargar PDF»; fotos solo con consentimiento (cifradas con el almacén de archivos); pasar los textos a `@e24/textos`; avisar a la familia de las incidencias graves (`notificaciones`) y usar la bitácora como evidencia en incidencias y disputas.

## 2026-12-11 09:11 (La Habana) · F1-27 · hecho

- Qué se hizo: chat por turno con filtro anti-contacto (D-49, migración 0023, módulo `services/api/src/chat`). `GET` y `POST /turnos/:id/chat` para la clienta, el prestador del turno y la coordinación: escriben desde la asignación hasta 24 h después del servicio (después solo leen; la coordinación siempre), el prestador sustituido pierde el acceso, `idLocal` opcional para reenviar sin duplicar. Filtro puro (`chat/filtro.ts`): teléfonos de 8 o más cifras con separadores, cifras con palabras (es/en) y letras por números; emails con `@`, «arroba», `(at)` y «punto»; frases y aplicaciones de contacto externo en español e inglés (WhatsApp y variantes, IMO, toDus, Telegram…, también con letras separadas o cifras por letras). Lo detectado se sustituye por `[•••]`, quien escribe recibe el aviso (es/en) y queda el intento en `chat_intento_contacto` sin sanción automática; texto y original cifrados; el original solo lo ve el personal en `GET /chat/intentos` (auditado, con el total de intentos por persona). Dirección del paciente con plazo: `GET /prestadores/yo/turnos/:id/direccion` (solo el prestador del turno, de la asignación a 24 h después).
- Pruebas: 513 en verde (antes 445): 68 nuevas en `chat.test.ts`. Criterio «batería de casos de evasión comunes»: 18 teléfonos (espacios, puntos, guiones, paréntesis, +53 y 0053, S/O/l por cifras, «o» suelta, cifras con palabras en es y en, fijo y extranjero), 6 emails (arroba/punto, (at)/(dot), [at]/[dot], mayúsculas con espacios), 24 frases es/en (wasap, guasap, w h a t s a p p, wh4ts4pp, t3l3gram, wa.me, por fuera, sin comisión, off the app, pay me directly…) y 15 mensajes normales que no se tocan (horas, tensión 120/80, fechas, «5to piso», «2 o 3», dosis 1/2, precios). Con Postgres: ocultación con aviso, reenvío sin duplicar, cifrado en la base, registro sin sanción, evidencia solo para la coordinación con auditoría; quién escribe, chat cerrado sin asignación y a las 25 h, sustitución; y la dirección dentro y fuera del plazo. `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-1319-b9071ab (`api` healthy, «instalada la version 20261211-1319-b9071ab», «migraciones: 1 nuevas, 22 previas», «API 20261211-1319-b9071ab (piloto) escuchando», «worker 20261211-1319-b9071ab en marcha»; db, redis y web en marcha). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio siete 500 seguidos durante unos 4 minutos tras el reinicio (la acción de reinicio sí constaba como `success`); esperar y reintentar bastó.
- Decisiones nuevas: D-49.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: el chat en la app del prestador (con cola sin conexión e `idLocal`), en la web del cliente y en el panel (con la lista de intentos por persona); aviso push del mensaje nuevo (evento nuevo en `notificaciones` con su plantilla); detectar un número partido en dos mensajes seguidos; que la familia observadora lea el chat si Max lo quiere; llevar los intentos a las señales de fuga del panel; pasar `AVISO_OCULTO` a `@e24/textos`.

## 2026-12-11 10:11 (La Habana) · F1-28 · hecho

- Qué se hizo: incidencias, SOS y calificaciones (D-50, migraciones 0024 y 0025, módulo `services/api/src/incidencias`). Incidencias por turno (`POST /turnos/:id/incidencias`) de los siete tipos de la especificación, con `idLocal` para reenviar sin duplicar y descripción cifrada; críticas (seguridad, acoso, SOS o marcadas `grave`) con plazo de 2 h y el resto de 24 h; la lista de la coordinación (`GET /incidencias?abiertas=1&estado=&turnoId=`) ordena por gravedad y plazo y marca `vencida`. Acoso o seguridad suspenden de forma preventiva e inmediata a la otra parte del turno. Cada crítica deja alerta en `alerta_operaciones` (tipos nuevos `incidencia_critica` y `sos`), aviso `emergencia` por push y SMS a cada coordinador y «ALERTA …» en el registro. La coordinación la toma (`/tomar`, cuenta como primera respuesta), añade evidencias (`/evidencias`: bitácora, check-in o chat por referencia, o nota cifrada) y resuelve (`/resolver`: reembolso, crédito, advertencia, suspensión, baja o sin acción; advertencia y sin acción levantan la suspensión preventiva). Quien reportó ve su incidencia sin las evidencias internas; todo auditado. SOS (`POST /turnos/:id/sos`, clienta o prestador del turno, con ubicación opcional) y `GET /emergencias/numeros`: 104, 105 y 106 marcados «pendientes de verificar» con el protocolo «llame primero a emergencias». Calificaciones mutuas (`POST`/`GET /turnos/:id/calificacion`, `GET /calificaciones/etiquetas`): 1 a 5 con etiquetas cerradas por autor y comentario cifrado, con el turno completado y hasta 7 días después; ocultas hasta que califican los dos o pasan 7 días (el worker publica cada minuto); media del prestador solo con lo publicado; nota < 3 a revisión (`GET /calificaciones/revision`, `POST /calificaciones/:id/revisar`).
- Pruebas: 521 en verde (antes 513): 8 nuevas en `incidencias.test.ts`: criterio «flujo de incidencia crítica probado» (acoso de la clienta: crítica con plazo de 2 h, reenvío sin duplicar, prestadora suspendida al instante, alerta y 4 avisos push/SMS a los dos coordinadores, descripción cifrada, lista de abiertas, tomar dentro del plazo, evidencias de chat y nota, evidencia mala 400 y de la prestadora 403, vista de quien reportó sin evidencias, acusada 403, resolución con suspensión, segunda resolución y evidencia tardía 409, auditoría completa); SOS (alerta `sos`, avisos, números, sin suspensión, sin duplicar, la clienta también, otra clienta y la coordinación 403, sin sesión 401); incidencia normal de 24 h vencida, acoso reportado por la prestadora que suspende a la clienta y se levanta con «sin acción»; calificaciones (ocultas hasta la segunda, nota baja a revisión, media publicada, etiquetas ajenas 400, doble 409, turno sin completar 409) y publicación a los 7 días con plazo vencido; reglas puras. `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-1420-5cd148c (`api` healthy, «instalada la version 20261211-1420-5cd148c», «migraciones: 2 nuevas, 23 previas», «API 20261211-1420-5cd148c (piloto) escuchando», «worker 20261211-1420-5cd148c en marcha»; db, redis y web en marcha; el worker viejo cayó al reiniciarse la base, como siempre). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio dos 500 pasajeros tras el reinicio; esperar 40 s y reintentar bastó.
- Decisiones nuevas: D-50.
- Pendiente para la siguiente pasada: seguir la cola. Para más adelante: botón SOS e incidencias en la app del prestador y la web del cliente (con los números visibles y la advertencia de verificación), pantalla de calificar al terminar y tarjeta de incidencias abiertas y vencidas en el panel; avisar a la coordinación cuando vence el plazo de una incidencia sin respuesta (hoy solo `vencida` en la lista); cancelar o reasignar los turnos futuros de una prestadora suspendida; usar la calificación mínima y las incidencias graves abiertas en el motor (D-50 ya deja `calificacion_media` al día); ejecutar reembolso y crédito desde la resolución; verificar los números 104, 105 y 106 antes del lanzamiento; que la familia observadora pueda pulsar SOS si Max lo quiere.

## 2026-12-11 11:11 (La Habana) · F1-31 · parcial

- Qué se hizo: primera parte del seguimiento en la web del cliente (D-51). API: `GET /solicitudes/:id` añade a cada turno la ficha pública del prestador asignado (nombre de pila, tipo, certificaciones verificadas, calificación media publicada, servicios completados, antecedentes verificados; nunca teléfono ni email). Web (`apps/web/src/app/Seguimiento.tsx`): botón «Ver seguimiento» en «Tus solicitudes» (no en borrador ni pendiente de pago) que abre la vista con el estado de la solicitud y una tarjeta por turno: estado del turno en palabras, ficha de quien atiende («Nuevo en enfermera24» sin nota publicada) con la explicación de que se habla por el chat y no se comparten teléfonos, botón «Ver código de llegada» (turno asignado o confirmado; `GET /turnos/:id/codigo-checkin`) y botón SOS con confirmación que llama a `POST /turnos/:id/sos` y muestra el protocolo y los números 104, 105 y 106 con enlace `tel:` y la nota «pendientes de verificar»; «Volver a tus solicitudes». Textos es/en nuevos `seguimiento.*` y `estadosTurno.*`.
- Pruebas: 526 en verde (antes 521): 5 nuevas en `apps/web/src/app/app.test.tsx` («Ver seguimiento» solo en solicitudes pagadas o en marcha; ficha con nombre, tipo, nota con un decimal, servicios y verificación sin `tel:`; «Nuevo», sin asignar sin código ni SOS, en curso sin código y con SOS, terminado sin SOS; la vista carga y ofrece volver; reglas puras), y en `ejecucion.test.ts` la ficha exacta del detalle y que no lleva teléfono ni email. `pnpm verificar` en verde (Prettier en `docs/nocturno/cola.json`, otra vez).
- Desplegado: 20261211-1518-6b62d7f (`api` healthy, «instalada la version 20261211-1518-6b62d7f», «migraciones: 0 nuevas, 25 previas», «API 20261211-1518-6b62d7f (piloto) escuchando», «worker 20261211-1518-6b62d7f en marcha»; db, redis y web en marcha). La comprobación pública de `/api/v1/salud` no se pudo hacer desde esta sesión (su red no alcanza enfermera24.com). El API de Docker de Hostinger dio dos 500 pasajeros tras el reinicio; esperar 40 s y reintentar bastó.
- Decisiones nuevas: D-51.
- Pendiente para la siguiente pasada (sigue F1-31): en la vista de seguimiento, la bitácora del paciente (`GET /pacientes/:id/bitacora` con el aviso y «Descargar PDF»), el chat del turno (`GET`/`POST /turnos/:id/chat`, con el aviso de ocultación), reportar incidencia (`POST /turnos/:id/incidencias`), confirmar el check-out (`POST /turnos/:id/confirmar-checkout`); al terminar, calificar (`POST /turnos/:id/calificacion` con `GET /calificaciones/etiquetas`), propina (no hay API: decidir y anotar) y «Volver a pedir a [nombre]» (`GET /solicitudes/prestadores-anteriores`); historial y favoritos (no hay API de favoritos: decidir). Falta el criterio: recorrido completo de extremo a extremo (puede seguir el patrón de `scripts/recorrido-pedir-3g.mjs` con la API simulada). El detalle de la solicitud no trae `pacienteId`: hará falta para la bitácora.
