# Aceptación de la fase 1 (F1-45)

Informe del 13/12/2026 (pasada de las 4:37 de La Habana), sobre el código de la rama `enfermera24` en `e6c2d48` más el modo `--nuevo` del recorrido de 3G añadido en esta pasada. Versión en producción: `20261213-0921-6b5e646`. Decisión: D-111.

## Veredicto

Los seis criterios de aceptación de la fase 1 de la especificación se cumplen **en el entorno de pruebas**: con Postgres real, la pasarela simulada y teléfonos emulados. Ninguno se ha probado todavía con usuarios, teléfonos, SMS ni pasarela reales, porque faltan las cuentas de TropiPay (F1-18) y de Expo (F1-37) y un proveedor de SMS. La fase 1 queda aceptada a nivel técnico. El piloto con usuarios reales necesita lo que dice «Lo que falta para el piloto» (abajo).

| #   | Criterio (especificación, «Fase 1»)                                  | Resultado                  | Evidencia principal                                                                                                     |
| --- | -------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1   | Un cliente nuevo pide y paga en menos de 3 min con 3G simulada       | Cumple (simulado)          | `scripts/recorrido-pedir-3g.mjs --nuevo`: 94,8 s desde abrir la app hasta la pasarela; sin entrar de nuevo, 49,4–50,4 s |
| 2   | Simulación de equidad: 1.000 solicitudes, 50 prestadores, ≤ 15 %     | Cumple                     | `packages/asignacion/src/equidad.test.ts`: 11,48 % a 13,33 % en cinco semillas; 14,37 % con un 10 % de rechazos         |
| 3   | Cero dobles asignaciones con 100 ofertas simultáneas                 | Cumple                     | `services/api/test/asignacion.test.ts`: 100 aceptaciones a la vez → 1 asignación (con Postgres)                         |
| 4   | Un pago solo se marca como cobrado tras la confirmación del servidor | Cumple (pasarela simulada) | `services/api/test/pagos.test.ts` (12 pruebas) y `tropipay.test.ts` (respuestas grabadas)                               |
| 5   | La bitácora funciona 24 h sin conexión y sincroniza sin duplicados   | Cumple (simulado, 72 h)    | `apps/mobile-prestador/src/sincronizacion.test.ts` y `services/api/test/bitacora.test.ts`                               |
| 6   | Prueba de seguridad sin hallazgos críticos ni altos abiertos         | Cumple (revisión interna)  | `docs/ASVS.md`: 0 críticos; 2 altos, corregidos; prueba de penetración externa pendiente                                |

Batería completa en esta pasada: `pnpm build` en verde y `pnpm test` con **840 pruebas en verde** (API 401 con Postgres, sin ninguna saltada; app del prestador 108; panel 86; web 78; `@e24/ui` 61; `@e24/asignacion` 53; `@e24/precios` 26; `@e24/esquemas` 16; `@e24/textos` 6; `@e24/config` 5). Producción a las 09:39 UTC (`vps_docker_containers`, VM 2241473, proyecto `enfermera24`): `api`, `db` y `redis` healthy; `web` y `worker` en marcha; `permisos` y `secretos` terminaron con 0.

## Detalle por criterio

### 1. Pedir y pagar en menos de 3 minutos con 3G simulada

- **Cómo se prueba:** `scripts/recorrido-pedir-3g.mjs` abre la web app construida (`vite preview`) en Chromium con un teléfono de 360 px y la red «3G lenta» de Chrome (400 kbit/s y 2 s de ida y vuelta). La API se simula con las mismas respuestas que da la real y cada llamada espera también 2 s. La persona lee 4 s cada pantalla y escribe despacio (120 ms por tecla). El recorrido falla si tarda 3 minutos o más, si alguna pantalla desborda los 360 px o si las llamadas no siguen el orden «crear solicitud → confirmar → pedir el pago».
- **Nuevo en esta pasada:** el modo `--nuevo` mide a un **cliente nuevo** de verdad: pantalla de entrada, teléfono, «Enviar código», 20 s de espera del SMS (supuesto, D-111), código de 6 cifras, «Añadir una persona» (nombre, año, sexo y movilidad) y después el mismo pedido (servicio, persona, modalidad, dirección con calles y municipio, resumen y «Confirmar y pagar con tarjeta»).
- **Resultado de hoy:** cliente nuevo **94,8 s**; quien ya había entrado, 50,4 s y 49,4 s. Diez capturas del cliente nuevo y seis del pedido, sin desbordes.
- **Límites:** el tiempo termina al llegar a la pasarela. Lo que tarda escribir la tarjeta en la página de TropiPay no se mide porque no hay sandbox (F1-18); quedan 85 s de margen. La API real no se ha medido desde Cuba (`docs/CONECTIVIDAD-CUBA.md` sigue «pendiente de medir»).
- **Para repetirlo:** `(cd apps/web && pnpm build && npx vite preview --port 4173)` y `node scripts/recorrido-pedir-3g.mjs [carpeta] --nuevo`.

### 2. Simulación de equidad

- **Cómo se prueba:** `simularEquidad` de `@e24/asignacion` reparte 1.000 solicitudes entre 50 prestadores con igual disponibilidad durante 30 días, con el mismo motor que usa la API (filtros, orden por menos horas recibidas y oferta secuencial). La diferencia es la distancia entre el que más horas recibe y el que menos, sobre el que más.
- **Resultado de hoy:** semillas `equidad-1` a `equidad-5`: 12,50 %, 13,33 %, 12,02 %, 12,85 % y 11,48 %; las 1.000 asignadas, ninguna escalada a la coordinación y nadie sin trabajo (mínimo 156 h, máximo 184 h). Con un 10 % de rechazos: 14,37 %, las 1.000 asignadas y sin alertas (nadie queda un 30 % por debajo de la media). La simulación es reproducible con la misma semilla.
- **Límites:** es una simulación; la equidad real se verá en el informe del panel («Indicadores») con datos del piloto.

### 3. Cero dobles asignaciones con 100 ofertas simultáneas

- **Cómo se prueba:** con Postgres, 100 ofertas de turnos que se solapan para la misma prestadora, aceptadas a la vez con `Promise.allSettled`: solo una acepta y la base tiene un único turno asignado a ella. Otra prueba lanza 20 llamadas simultáneas para ofrecer el mismo turno: queda una sola oferta pendiente.
- **Resultado de hoy:** las dos en verde (792 ms y 42 ms).
- **Límites:** la prueba corre contra un solo proceso de API, que es como corre el piloto (un solo proceso de API, `docs/PLAN-FASE1.md`). Si en la fase 2 hay varios procesos, repetirla con dos.

### 4. Un pago solo se marca como cobrado tras la confirmación del servidor

- **Cómo se prueba:** `pagos.test.ts`, con Postgres y la pasarela simulada: la vuelta del navegador con `?estado=pagado&status=APPROVED` deja el pago `pendiente` y la solicitud en `pendiente_pago`; una notificación con firma falsa se rechaza; la firmada cobra y repetirla no duplica nada; si la notificación se pierde, la consulta de servidor a servidor confirma; un importe distinto no cobra; diez avisos a la vez dan un solo cobro; dos enlaces pagados dejan el segundo como «duplicado» para reembolsar. El adaptador de TropiPay (`tropipay.test.ts`, respuestas grabadas, sin red) rechaza una firma inválida y no cobra si su API aún no da el pago por completado.
- **Resultado de hoy:** en verde, incluido el recorrido de extremo a extremo (`recorrido-cliente.test.ts`: pedir, pagar, atender, cerrar, calificar y volver a pedir).
- **Límites:** falta validarlo contra el sandbox real de TropiPay (F1-18, credenciales de Max) y la conciliación con datos reales.

### 5. Bitácora 24 h sin conexión, sin duplicados

- **Cómo se prueba:** en la app del prestador, `sincronizacion.test.ts` hace un turno de 8 h sin red (check-in, 24 entradas de bitácora y check-out), pasa **72 h** sin red (el objetivo no funcional, más que las 24 h del criterio) reiniciando la app cada 6 h, y al volver la red pierde la primera respuesta y recibe un 503: todo llega una sola vez, con la hora del teléfono y sin gastar batería (como mucho una llamada cada 15 min). En la API, `bitacora.test.ts` comprueba que sincronizar dos veces la misma entrada no la duplica (`idLocal`) y que el PDF se exporta.
- **Resultado de hoy:** en verde.
- **Límites:** la prueba usa un almacén en memoria y un servidor simulado. Hay que repetirla en un teléfono Android real con el APK (F1-37): modo avión 24 h y volver.

### 6. Prueba de seguridad sin críticos ni altos abiertos

- **Cómo se prueba:** revisión interna estilo OWASP ASVS nivel 2 (F1-38 y F1-39, `docs/SEGURIDAD.md` y `docs/ASVS.md`), con pruebas automáticas de los controles (cabeceras, límites, firmas, sesiones, 2FA, cifrado, exportación y baja).
- **Resultado:** 0 críticos; 2 altos (A-01 y A-11), corregidos; 5 medios, 4 corregidos y A-07 (sin antivirus en los archivos subidos, por la RAM del VPS) aceptado en la fase 1 (D-75); 4 bajos, 1 corregido y 3 aceptados con su motivo. Contenedores sin root salvo `db` (baja sola a `postgres`) y los servicios de una vez sin red.
- **Límites:** es una revisión interna, no una prueba de penetración externa. Esa prueba queda para antes del lanzamiento público (`docs/SEGURIDAD.md`); se recomienda hacerla antes de guardar datos de salud de pacientes reales.

## Requisitos no funcionales

| Requisito                                     | Estado                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Disponibilidad 99,5 % y latencia p95 < 500 ms | Sin medir con tráfico real; la API publica sus métricas en «Sistema» del panel (F1-41). Medir durante el piloto                 |
| Web app interactiva en < 5 s con 3G lenta     | Sin medida aparte; el recorrido de 3G incluye la primera carga dentro de su tiempo total                                        |
| APK < 30 MB, Android 8 o superior             | Sin medir: el APK no se ha compilado (F1-37)                                                                                    |
| Pantallas desde 360 px                        | El recorrido de 3G falla si algo desborda a 360 px; las rondas de diseño revisaron 360 y 390 px con letra al 200 %              |
| WCAG 2.1 AA                                   | Pruebas de contraste de cada par de colores usado (`@e24/ui` y la app del prestador); sin auditoría externa                     |
| Español de Cuba e inglés                      | Todas las superficies en los dos idiomas (`@e24/textos`)                                                                        |
| Escala (10.000 clientes, 1.000 turnos/día)    | Sin prueba de carga; el VPS actual es más pequeño que el recomendado                                                            |
| 72 h sin red en la app del prestador          | Cumple en simulación (criterio 5)                                                                                               |
| Aviso crítico en < 2 min en el 95 %           | Push y SMS para los eventos críticos, con tres reintentos dentro de los 2 min (`notificaciones.test.ts`); proveedores simulados |

## Lo que falta para el piloto con usuarios reales

### Lo que solo puede dar Max

1. **TropiPay:** credenciales de sandbox en las variables del proyecto en hPanel (F1-18, `docs/DESPLIEGUE.md`); después, la cuenta de empresa y una prueba con tarjetas reales, en especial las emitidas en EE. UU.
2. **Expo:** cuenta y `EXPO_TOKEN` para compilar el APK (F1-37, `docs/APK.md`); comprobar que pesa menos de 30 MB y guardar la clave de firma fuera del repositorio.
3. **SMS:** un proveedor que entregue en Cuba (hoy simulado, D-10). Sin él nadie puede entrar con el código ni recibir los avisos críticos.
4. **Conectividad desde Cuba:** abrir `https://enfermera24.com/diagnostico` con datos móviles y con Wi-Fi (5 minutos, `docs/CONECTIVIDAD-CUBA.md`).
5. **Copias fuera del VPS:** elegir destino (otro VPS o almacenamiento compatible con S3) y guardar aparte la clave de datos (F1-40).
6. **VPS:** la especificación recomienda 2 vCPU y 8 GB; hoy es 1 vCPU y 4 GB compartidos con vigía. Subir de plan o separar antes del piloto real.
7. **Decisiones de negocio:** comisión, regla definitiva de efectivo, método de liquidación a prestadores, compensación y penalizaciones por sustitución y umbral de doble aprobación de reembolsos (`docs/OPERACIONES.md`).
8. **Coordinación:** el teléfono atendido durante los turnos, para que la app lo muestre cuando el SOS no llega por falta de red (D-93).
9. **Abrir el sitio:** hoy es privado (D-06); solo cuando el área legal apruebe los textos públicos.

### Legal (pendiente de validación legal)

- Términos y condiciones, política de privacidad, contrato del prestador y consentimiento informado redactados por abogado. La especificación pide versionarlos en la plataforma con la aceptación registrada; esta revisión **no encontró ese mecanismo en el código** (el paciente guarda quién da el consentimiento y su parentesco, sin texto ni versión). Es el hueco de producto más importante antes de tener usuarios reales.
- Figura legal del prestador y si la plataforma puede cobrar en su nombre.
- Revisión de todo texto público por el área legal (Decreto-Ley 91/2024), también en las tiendas.
- Números de emergencia (104, 105 y 106) y protocolo del SOS.
- Comprobante de liquidación como justificante fiscal y qué datos se pueden guardar en una incidencia o un SOS.
- Plan de respuesta a incidentes de seguridad con aviso a los afectados (plazos y a quién avisar).

### Técnico

- Versionado de los documentos legales con aceptación registrada (ver arriba), cuando haya textos del abogado.
- Huecos operativos que siguen abiertos en `docs/OPERACIONES.md` («Lo que falta», puntos 4 a 9): cerrar una disputa, el ajuste manual y crear una incidencia desde el panel no tienen pantalla; el crédito al cliente no se descuenta en ningún pago; la liquidación no guarda método ni referencia del pago externo; la suspensión preventiva no quita los turnos ya asignados; `operacion.alertaRetrasoCheckInMin` y `operacion.retencionSaldoHoras` no se leen de la configuración; el texto de «Incidencias» sobre las dos aprobaciones.
- Rotación del registro de Docker en el próximo cambio del compose (F1-41).
- Repetir con lo real: la bitácora en un teléfono en modo avión 24 h, el pago contra el sandbox, el aviso crítico con el proveedor de SMS y el recorrido de 3G desde Cuba.
- Prueba de penetración externa antes del lanzamiento público (recomendada antes de datos de salud reales).

### Operación

- Reclutar y verificar a los 20 a 30 prestadores del piloto con la pestaña «Verificación» del panel (referencias, entrevista, antecedentes y documentos).
- Cuentas reales del personal con 2FA y el catálogo con su base legal cargada.
- Formar a la coordinación con `docs/OPERACIONES.md`.

## Cómo repetir esta aceptación

```sh
pnpm install --frozen-lockfile
eval "$(sh scripts/pg-local.sh)"        # Postgres de pruebas
pnpm build && pnpm test                 # 840 pruebas
(cd apps/web && npx vite preview --port 4173) &
node scripts/recorrido-pedir-3g.mjs /tmp/capturas --nuevo
node scripts/recorrido-pedir-3g.mjs /tmp/capturas
```
