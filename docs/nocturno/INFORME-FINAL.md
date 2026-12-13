# enfermera24 · Informe final de la construcción de la fase 1

Escrito el 13/12/2026 en la pasada de las 6:07 de La Habana, cuando `node scripts/cola.mjs vigente` salió con 4: en la cola no queda ningún trabajo pendiente, parcial ni en curso. Rama `enfermera24` de `maxmenendez-arch/kotaru`. El detalle de cada criterio, con su evidencia y sus límites, está en `docs/ACEPTACION-FASE1.md` (F1-45, D-111); este informe lo resume y añade los siguientes pasos.

## En una línea

La fase 1 está construida y aceptada **a nivel técnico**: 54 de 56 trabajos hechos, los seis criterios de la especificación se cumplen en el entorno de pruebas, y el sitio corre en privado en `enfermera24.com`. Para el piloto con usuarios reales faltan dos trabajos que solo Max puede desbloquear (TropiPay y Expo), un proveedor de SMS y la revisión legal.

## Qué se construyó

- **Monorepo** con `pnpm build`, `pnpm test` y `pnpm verificar` (formato, tipos, lint y pruebas): **840 pruebas en verde** en la última batería (API 401 con Postgres real, app del prestador 108, panel 86, web 78, `@e24/ui` 61, `@e24/asignacion` 53, `@e24/precios` 26, `@e24/esquemas` 16, `@e24/textos` 6, `@e24/config` 5).
- **API única** (`services/api`) con 33 migraciones: entrada con código de un solo uso, tokens y roles, 2FA para el personal, contraseña opcional con Argon2id, datos de salud cifrados por campo con cada lectura auditada, pacientes, familia y observadores, configuración y feature flags auditados, catálogo con base legal obligatoria, precios y cancelación, prestadores y verificación, disponibilidad, solicitudes con su máquina de estados, motor de asignación (filtros con motivo, turno justo, oferta secuencial sin dobles asignaciones), planes de 7, 15 y 30 días con continuidad, pagos detrás de `PaymentProvider` (simulado; TropiPay hecho y probado sin red), libro contable de doble entrada, comisiones y efectivo, cancelaciones y reembolsos, conciliación diaria y liquidación semanal asistida con comprobante en PDF, avisos por dos canales, confirmación previa y sustitución automática, check-in y check-out, bitácora sin conexión, chat con filtro anti-contacto, calificaciones, incidencias y SOS, analítica sin datos identificables y señales de fuga con acciones.
- **Worker** (BullMQ) para ofertas, recordatorios, sustituciones, conciliación y avisos.
- **Web app de cliente** (PWA, `apps/web`): registro, familia, pedir y pagar, seguimiento, tras el turno; en español de Cuba e inglés; usable desde 360 px con letra al 200 %.
- **Panel de operaciones** (`apps/admin`): monitor, cola, asignación con su explicación, verificación, incidencias, finanzas, indicadores, catálogo, configuración, sistema y auditoría.
- **App Android del prestador** (`apps/mobile-prestador`, Expo): ofertas, agenda, trabajo sin conexión (72 h simuladas), disponibilidad, documentos y ganancias. Configurada para compilar el APK, pero sin compilar (F1-37).
- **Diseño:** sistema accesible (`@e24/ui`) y tres rondas de diseño premium sobre las tres superficies (F1-48, F1-49; D-94 a D-110).
- **Operación y seguridad:** despliegue en el VPS con secretos generados y guardados por el propio VPS (D-13), copias de seguridad, observabilidad, modelo de amenazas (`docs/SEGURIDAD.md`), revisión estilo ASVS nivel 2 (`docs/ASVS.md`), procedimientos (`docs/OPERACIONES.md`), guía de publicación (`docs/PUBLICACION.md`) y datos de prueba sintéticos de La Habana.
- **Decisiones:** D-01 a D-111 en `docs/DECISIONES.md`.

## Estado en producción

Versión `20261213-0921-6b5e646`, desplegada el 13/12/2026 a las 09:22 UTC. Comprobada en esta pasada a las 10:20 UTC (VM 2241473, proyecto `enfermera24`): `api`, `db` y `redis` healthy; `web` y `worker` en marcha; `permisos` y `secretos` terminaron con 0; en el registro, «API 20261213-0921-6b5e646 (piloto) escuchando» y «worker 20261213-0921-6b5e646 en marcha». El sitio sigue privado (contraseña y `noindex`, D-06), con pagos y avisos simulados. 67 despliegues anotados en `docs/nocturno/despliegues.md`.

## Criterios de aceptación de la fase 1

| #   | Criterio                                                             | Estado                     | Evidencia                                                                                |
| --- | -------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | Un cliente nuevo pide y paga en menos de 3 min con 3G simulada       | Cumple (simulado)          | `scripts/recorrido-pedir-3g.mjs --nuevo`: 94,8 s hasta la pasarela a 360 px              |
| 2   | Simulación de equidad: 1.000 solicitudes, 50 prestadores, ≤ 15 %     | Cumple                     | 11,48 % a 13,33 % en cinco semillas; 14,37 % con un 10 % de rechazos                     |
| 3   | Cero dobles asignaciones con 100 ofertas simultáneas                 | Cumple                     | 100 aceptaciones a la vez → 1 asignación, con Postgres                                   |
| 4   | Un pago solo se marca como cobrado tras la confirmación del servidor | Cumple (pasarela simulada) | `pagos.test.ts` (12 pruebas) y `tropipay.test.ts` (respuestas grabadas, sin red)         |
| 5   | La bitácora funciona 24 h sin conexión y sincroniza sin duplicados   | Cumple (simulado, 72 h)    | `sincronizacion.test.ts` y `bitacora.test.ts`                                            |
| 6   | Prueba de seguridad sin hallazgos críticos ni altos abiertos         | Cumple (revisión interna)  | `docs/ASVS.md`: 0 críticos; 2 altos, corregidos; prueba de penetración externa pendiente |

Ninguno se ha probado todavía con usuarios, teléfonos, SMS ni pasarela reales.

## Lo bloqueado y qué necesita de Max

| Trabajo | Qué está hecho                                                                                 | Qué falta de Max y cómo darlo                                                                                                                                                                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1-18   | Adaptador de TropiPay con 25 pruebas sin red (firma inválida → 401)                            | Credenciales de **sandbox** de TropiPay en las variables del proyecto `enfermera24` en hPanel: `E24_PAGOS_PROVEEDOR`, `E24_TROPIPAY_ENTORNO`, `E24_TROPIPAY_CLIENT_ID` y `E24_TROPIPAY_CLIENT_SECRET` (pasos en `docs/DESPLIEGUE.md`). Después basta con decir «ya están las claves de TropiPay», sin pegarlas. |
| F1-37   | Pestañas de disponibilidad, documentos y ganancias; `eas.json` y `app.json` listos para el APK | Cuenta de Expo a nombre de LEHA y su token guardado como secreto `EXPO_TOKEN` del repositorio en GitHub (pasos en `docs/APK.md`). Después una pasada compila el APK y comprueba que pesa menos de 30 MB.                                                                                                        |

Además, sin trabajo en la cola (de `docs/ACEPTACION-FASE1.md`, «Lo que falta para el piloto»):

1. **SMS:** un proveedor que entregue en Cuba. Sin él nadie entra con el código ni recibe los avisos críticos.
2. **Conectividad desde Cuba:** abrir `https://enfermera24.com/diagnostico` con datos móviles y con Wi-Fi (5 minutos).
3. **Copias fuera del VPS:** elegir destino y guardar aparte la clave de datos.
4. **VPS:** la especificación pide 2 vCPU y 8 GB; hoy es 1 vCPU y 4 GB compartidos con vigía.
5. **Decisiones de negocio:** comisión, tarifas (las de D-21 son marcadoras), regla definitiva de efectivo, método de liquidación, plazo de sustitución garantizada, compensación y penalizaciones, umbral de doble aprobación de reembolsos, precio de la membresía.
6. **Coordinación:** el teléfono atendido durante los turnos (D-93).
7. **Legal (pendiente de validación legal):** términos, privacidad, contrato del prestador y consentimiento informado redactados por abogado; figura legal del prestador; revisión de todo texto público; números de emergencia y protocolo del SOS; fiscalidad de comisiones y liquidaciones; normativa de EE. UU. para pagadores y pasarela.
8. **Abrir el sitio:** solo cuando legal apruebe los textos públicos (D-06).

## Siguientes pasos: de la fase 1 al piloto y a la fase 2

### Antes del piloto con usuarios reales (técnico)

1. **Versionado de los documentos legales con aceptación registrada** (términos, privacidad, contrato del prestador, consentimiento informado). La especificación lo pide y no existe en el código: es el hueco de producto más importante (D-111). Se puede construir ya con textos de relleno y cargar los del abogado después.
2. **Huecos operativos** de `docs/OPERACIONES.md` («Lo que falta», puntos 4 a 9): cerrar una disputa, asiento de ajuste manual y crear una incidencia desde el panel; descontar el crédito al cliente en el pago; guardar método y referencia de la liquidación externa; quitar los turnos asignados en una suspensión preventiva; leer `operacion.alertaRetrasoCheckInMin` y `operacion.retencionSaldoHoras` de la configuración.
3. **Repetir con lo real** en cuanto lleguen las cuentas: el pago contra el sandbox de TropiPay, la bitácora en un Android con el APK en modo avión 24 h, el aviso crítico con el proveedor de SMS y el recorrido de 3G desde Cuba.
4. Rotación del registro de Docker en el próximo cambio del compose (F1-41).
5. Prueba de penetración externa antes de guardar datos de salud de pacientes reales.

### Fase 2: lanzamiento público (especificación, 4 a 6 semanas)

Lo que ya existe de la lista de la fase 2: planes de 7, 15 y 30 días (F1-16), favoritos (F1-13), sustitución automática (F1-24), familiares observadores (F1-05), inglés en todas las superficies, detección de fuga (F1-42) e indicadores de equidad en el panel (F1-34). Lo que falta:

1. **App de cliente en Android e iOS** (hoy el cliente usa la PWA).
2. **Sitio web público optimizado para buscadores**, solo con los servicios autorizados del catálogo y tras la revisión legal.
3. **Membresía:** `@e24/precios` ya admite su descuento (`descuentoMembresia`), pero no hay producto ni alta; la API siempre calcula sin membresía.
4. **Sustitución garantizada** con el plazo que fije Max, visible para el cliente.
5. **Liquidaciones automáticas** (hoy asistidas, F1-22), cuando esté decidido el método de pago a prestadores.
6. **Informe de equidad** para el piloto a partir de los indicadores del panel.
7. **Publicación** en Apklis, Google Play y App Store, y APK descargable desde la web (`docs/PUBLICACION.md`; cuentas de Max, pendiente de validación legal).

Criterios de aceptación de la fase 2: apps aprobadas en las tres tiendas más APK en la web; un plan de 15 días que se asigna, sustituye un turno y se liquida sin intervención manual; indicadores clave en el panel con datos reales del piloto.

### Para seguir construyendo

La tarea «enfermera24 · Construcción (:07)» quedó desactivada con este informe. La otra, «enfermera24 · Construcción nocturna (:37)», no se pudo desactivar desde esta pasada (el programador pide la aprobación de Max para cambiar otra tarea): en su próxima pasada verá este informe y se desactivará sola; si no, Max la apaga desde la lista de tareas programadas. Para una nueva tanda, añadir trabajos a `docs/nocturno/cola.json` (por ejemplo, F1-50 versionado legal, F1-51 huecos operativos, y los de la fase 2) y volver a activar las dos tareas «enfermera24 · Construcción (:07)» y «enfermera24 · Construcción (:37)». F1-18 y F1-37 se retoman en cuanto Max dé las credenciales: siguen en la cola como `bloqueado`.
