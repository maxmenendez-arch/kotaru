# Operaciones de enfermera24 (piloto de la fase 1)

Procedimientos para el personal de coordinación, soporte y finanzas: sustitución, incidencia y disputa, SOS, conciliación y liquidación. Revisados contra el código de la rama `enfermera24` el 12/12/2026 (versión desplegada 20261212-2021-2344479; trabajo F1-44, D-91). Cada procedimiento dice qué hace el sistema solo, qué hace una persona y desde dónde, y qué falta; los huecos están juntos al final, en «Lo que falta».

Todas las rutas de la API van bajo `/api/v1`. Los textos entre comillas son los que se ven en el panel (`apps/admin`).

## Antes de empezar

- **Doble factor.** Todo el personal (coordinador, verificador, soporte, finanzas, administrador) entra al panel con 2FA; sin él la API responde 403 `requiere_2fa` (`services/api/src/identidad/acceso.ts`).
- **Piloto.** Los pagos son simulados (`E24_PAGOS_PROVEEDOR=simulado`, prohibido en producción) y los avisos también (`NotificadorSimulado`, D-10): **hoy no sale ningún SMS ni push real**. Cuando el procedimiento dice «el sistema avisa», en el piloto el aviso queda en el outbox y en la bandeja de la app, no en el teléfono. Hay que llamar.
- **Configuración.** Solo el administrador cambia los valores (`PUT /configuracion/:clave`, auditado como `cambiar_configuracion`); coordinación y finanzas los pueden ver. Los procesos leen la configuración con 30 s de caché.

### Quién ve qué en el panel

| Pestaña               | Quién la ve                                     | Para qué                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «Monitor»             | coordinación, soporte, administración           | «Alertas sin ver» (SOS, incidencia crítica, retraso de check-in) con «Marcar vista»; check-in tardío (con «Marcar no presentado», solo coordinación), escalados, sin asignar, sin confirmar en 24 h, llamadas pendientes, incidencias abiertas y «Sustituciones». Código de llegada (coordinación y administración). Se refresca cada 20 s (F1-47, D-95). |
| «Cola» y «Asignación» | coordinación, administración                    | Explicación de cada asignación y «Asignar a mano» (solo coordinación).                                                                                                                                                                                                                                                                                    |
| «Incidencias»         | coordinación, soporte, administración           | Incidencias y SOS: tomar, añadir notas, resolver. No se refresca sola.                                                                                                                                                                                                                                                                                    |
| «Finanzas»            | coordinación, soporte, finanzas, administración | Reembolsos; «Cobros en efectivo sin confirmar» (coordinación y administración); «Conciliación con la pasarela» y «Liquidaciones de la semana» (finanzas y administración).                                                                                                                                                                                |
| «Sistema»             | coordinación, soporte, administración           | Estado del worker, copias, avisos y cola de tareas.                                                                                                                                                                                                                                                                                                       |
| «Auditoría»           | administración                                  | Registro de acciones sensibles.                                                                                                                                                                                                                                                                                                                           |

### Tareas automáticas del worker (`services/api/src/worker.ts`)

| Tarea            | Cuándo            | Qué hace                                                                                                                                                                                  |
| ---------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `asignacion`     | cada minuto       | Recordatorios y autoconfirmaciones, sustituciones por falta de confirmación, alerta de retraso de check-in, ofertas (vence, ofrece, escala) y publicación de calificaciones a los 7 días. |
| `latido`         | cada minuto       | Marca el worker como vivo y avisa por push a coordinación de copia vencida o fallida, avisos fallidos o atascados, tareas fallidas y cola atascada (una vez por alerta y día).            |
| `notificaciones` | cada 10 s         | Entrega el outbox: críticos primero, 6 intentos con espera creciente (tope 10 min).                                                                                                       |
| `copia`          | 3:30 de La Habana | Copia de seguridad de la base (y a los 2 min de arrancar si no hay una buena en 26 h).                                                                                                    |
| `conciliacion`   | 4:00 de La Habana | Concilia el día anterior con la pasarela.                                                                                                                                                 |

## 1. Sustitución de un prestador

### Cuándo ocurre

1. **Sin confirmación (automática).** El turno sigue `asignado` 3 h antes del inicio, después de al menos un recordatorio y sin recordatorio en los últimos 30 min (`margenConfirmacionMin`). Quien acepta dentro de las 3 h previas queda confirmado solo.
2. **Cancelación del prestador.** `POST /prestadores/yo/turnos/:id/cancelar` con motivo `enfermedad`, `emergencia`, `conflicto`, `personal` u `otro`; solo un turno propio `asignado` o `confirmado` que no ha empezado. Enfermedad y emergencia cuentan como justificadas.
3. **No presentado (coordinación).** `POST /turnos/:id/no-presentado` con un motivo de 5 a 500 caracteres; solo si el turno ya empezó, no ha terminado y sigue `asignado` o `confirmado` (con check-in ya no se puede).

Recordatorios: 24 h antes (pide confirmar; evento crítico, push y SMS) y 3 h antes (solo a turnos confirmados; solo push). Confirmar: `POST /prestadores/yo/turnos/:id/confirmar`.

### Qué hace el sistema (en una transacción)

- Anota la sustitución con plazo de 3 h (`sustitucionGarantizadaHoras`); el plazo solo alimenta el indicador «sustitución a tiempo» (meta 90 %), no dispara nada al vencer.
- Si no está justificada, anota puntos de penalización al saliente (no presentado 3, sin confirmación 1, cancelación 2). **MARCADOR (D-45).**
- Anota un crédito al cliente: fracción del precio del turno (no presentado 20 %, sin confirmación 10 %, cancelación 10 %). **MARCADOR (D-45).**
- El turno vuelve a `pendiente` sin prestador; la solicitud pasa a `buscando` (por `no_presentado` si esa fue la causa).
- Avisa al cliente (`sustitucionCliente`, crítico) y al saliente si no canceló él (`sustitucionPrestador`, crítico). **A la coordinación no le avisa.**
- Audita `sustitucion` con causa, motivo, justificación, saliente y compensación.
- Ofrece el turno en el acto: excluye al saliente, oferta urgente de 10 min, sigue ofreciendo aunque el turno haya empezado. Al aceptar alguien, cierra la sustitución y avisa al cliente con el nombre de pila de quien llega.
- **Escala** a coordinación tras 5 ofertas sin éxito o si no hay candidatos: solo lo anota (`escalado_en`, «N ofertas sin éxito (sustitución)» o «sin candidatos disponibles»); el motor deja de ofrecer ese turno y nadie recibe aviso.

### Qué hace la coordinación

1. **Vigilar.** En «Monitor», «Sin asignar» y «Sin confirmar (próximas 24 h)». Llamar a quien tenga un turno sin confirmar antes de que salte la sustitución automática (en el piloto el recordatorio no llega al teléfono).
2. **No presentado.** Si a los 15 min del inicio no hay check-in (grupo «Check-in tardío (más de 15 min)») y el prestador no contesta, en la fila del turno: «Marcar no presentado» → «Motivo (qué se hizo para localizar a la prestadora)» (5 a 500 caracteres) → «Confirmar no presentado» (solo coordinación; `POST /turnos/:id/no-presentado`). Abre la sustitución urgente y cuenta como falta de la prestadora (F1-47).
3. **Turno escalado.** Sale en «Monitor» → «Escalados a la coordinación», con el motivo, el turno y la solicitud (F1-47). Pestaña «Asignación» → «Explicación de la asignación» → identificador de la solicitud → «Ver». Si sale «Escalado a la coordinación: …», buscar a alguien por teléfono y usar «Asignar a mano»: «Quién atiende», «Motivo de la asignación manual (obligatorio)», «Asignar». La API comprueba que el prestador esté `aprobado` y sin solape, anula las ofertas, cierra la sustitución, avisa a las dos partes y audita `asignacion_manual`. Es la única salida de un turno escalado.
4. **Cliente.** Llamar al cliente para confirmar quién llega y cuándo. El crédito queda anotado, pero **hoy no se descuenta en ningún pago**: decirle que se aplicará más adelante, sin prometer importe.
5. Consultar el historial: «Monitor» → «Sustituciones» («Solo las abiertas» o «Todas (últimas 200)»): causa, quién sale y quién entra, si penaliza, plazo, escalada o cubierta, y el turno y la solicitud (`GET /sustituciones`; coordinación, soporte, administración; F1-47).

## 2. Incidencia y disputa

### Cómo entra una incidencia

- `POST /turnos/:id/incidencias` (cliente, prestador o personal) con tipo `no_presentado`, `retraso`, `trato_inadecuado`, `dano_perdida`, `cobro`, `seguridad` o `acoso`, descripción y `grave` opcional. La web del cliente y la app del prestador («Reportar un problema» en la tarjeta del turno, desde F1-46, D-93) lo permiten con el turno asignado, confirmado, en curso o completado; en la app solo salen los turnos de la agenda (los terminados, mientras quede algo por cerrar).
- **Crítica** si es `seguridad`, `acoso` o `sos`, o si se marcó grave: primera respuesta en 2 h; el resto, 24 h.
- `seguridad` y `acoso`: **suspensión preventiva inmediata** de la otra parte (prestador `suspendido`, fuera del motor; o la cuenta del cliente). La suspensión no quita los turnos que ya tenía asignados.
- Crítica: alerta de operaciones y aviso `emergencia` (push y SMS) a cada coordinador activo.
- La descripción y las notas van cifradas; cada lectura del personal se audita (`incidencia_leida`).

### Qué hace la coordinación (pestaña «Incidencias»)

1. Pulsar «Actualizar ahora» (no se refresca sola). «Mostrar: Por cerrar» lista primero las críticas y las más próximas a vencer («Responder antes de las …» o «Vencida: …»).
2. «Ver la incidencia» → «Tomar la incidencia» (pasa a `en_revision` y cuenta como primera respuesta).
3. Llamar a las dos partes (el detalle solo muestra los identificadores de solicitud y turno; los teléfonos se buscan aparte). Añadir lo que se sepa con «Nota para las evidencias» → «Añadir la nota». Sin datos de salud innecesarios.
4. «Resolver»: elegir «Resolución» y escribir «Qué se decidió y por qué».
   - «Sin acción», «Advertencia», «Reembolso» o «Crédito»: levantan la suspensión preventiva de esa incidencia.
   - «Suspensión»: suspende a la otra parte. «Baja»: baja definitiva.
   - «Reembolso» y «Crédito» **solo se anotan**: el reembolso se pide aparte en «Finanzas» (abajo); el crédito manual no tiene camino todavía.
5. Se audita cada paso (`incidencia_reportada`, `incidencia_tomada`, `incidencia_evidencia`, `incidencia_resuelta:<resolución>`).

### Reembolso («Finanzas» → «Reembolsos»)

1. Coordinación, soporte o finanzas: «Pedir un reembolso» con el identificador de la solicitud, el importe en USD y el motivo. Solo cobros con tarjeta; tope: lo cobrado menos lo ya comprometido y lo retenido por cancelación.
2. Hasta 30 USD se ejecuta en el acto; por encima necesita la aprobación de otra persona de finanzas o administración («Aprobar y ejecutar» o «Rechazar» con nota). Nunca aprueba quien lo pidió. Umbral **MARCADOR (D-42)**.
3. Solo se crea el asiento del libro; la devolución a la pasarela no se ordena desde el sistema (D-42): finanzas la hace en la pasarela.

### Disputa (solicitud `en_disputa`)

- Hoy solo entra por el efectivo: el cliente (o coordinación) responde que no está conforme con un cobro en efectivo (`POST /turnos/:id/efectivo/respuesta` con `conforme=false`).
- Se cierra con `POST /solicitudes/:id/transicion` hacia `completada`, `calificada` o `reembolsada` y un motivo (solo coordinación; queda en el historial de la solicitud). Sin pantalla.
- Un check-out «no conforme» del cliente solo se guarda: no crea incidencia ni alerta. Si un cliente lo dice por teléfono, abrir una incidencia `cobro` o la que toque.

## 3. SOS durante un turno

### Qué pasa al pulsarlo

- Lo pueden pulsar el cliente (web: «SOS: emergencia» → «Sí, avisar», con el turno asignado, confirmado o en curso) y el prestador (app, tarjeta del turno en la agenda: «SOS: emergencia» → «Sí, avisar», con el turno en curso o asignado o confirmado desde 2 h antes del inicio hasta su fin; F1-46, D-93). El personal y el familiar observador no pueden.
- Si la app del prestador no tiene red, la alerta **no llega**: la app muestra los números de emergencia y le pide llamar a emergencias y después a la coordinación, y ofrece reenviarla. La coordinación debe tener un teléfono atendido durante los turnos (la app aún no lo muestra: falta el número).
- El sistema crea una incidencia `sos` crítica (2 h), una alerta de operaciones, un aviso `emergencia` (push y SMS) a cada coordinador activo (no a soporte ni administración) y la auditoría `sos_activado`. No suspende a nadie ni cambia el turno.
- A quien lo pulsó le muestra los números de emergencia: 104 ambulancia, 105 bomberos, 106 policía, con «Números pendientes de verificar antes del lanzamiento.» y el protocolo «Llame primero a emergencias…».

### Qué hace la coordinación

1. **En el piloto el aviso no llega al teléfono:** tener «Monitor» abierto durante los turnos. El SOS sale arriba del todo en «Alertas sin ver» (SOS primero, después incidencias críticas y retrasos) y en «Incidencias abiertas»; en «Incidencias» sale arriba como «SOS · Crítica · Abierta». «Marcar vista» quita la alerta de la lista de todos y queda auditado (`alerta_vista`, con quién y cuándo); no toma la incidencia (F1-47, D-95).
2. «Tomar la incidencia» y **llamar en el acto** al cliente y al prestador. Si hay riesgo para la vida, confirmar que llamaron al 104 (o llamar la coordinación).
3. Anotar lo ocurrido con notas (hora, a quién se llamó, qué se decidió). La ubicación, si llegó, se guarda pero no se muestra.
4. Si hubo un problema de seguridad entre las partes, abrir además una incidencia `seguridad` (suspende de forma preventiva a la otra parte).
5. Resolver cuando la situación esté cerrada.

### Retraso de llegada

A los 15 min del inicio sin check-in, el sistema anota una alerta `retraso_checkin` (sale en «Monitor» → «Alertas sin ver») y avisa al cliente (solo push); a la coordinación no le manda aviso. El turno sale en «Monitor» → «Check-in tardío (más de 15 min)»: llamar al prestador y, si no aparece, seguir el paso 2 de la sustitución. Si el cliente perdió el código de llegada o se bloquea tras 5 fallos, en la fila del turno (check-in tardío o sin confirmar): «Ver el código de llegada» para dictarlo o «Generar un código nuevo» (el anterior deja de valer). Solo coordinación y administración; cada consulta y cada código nuevo quedan auditados (`codigo_checkin_visto`, `codigo_checkin_regenerado`; F1-47).

## 4. Conciliación diaria

### Qué hace el sistema

- A las 4:00 de La Habana concilia el día anterior: cada pago con tarjeta de la pasarela en uso de ese día se consulta a la pasarela y se compara con nuestro registro y con su asiento. No revisa el efectivo ni las liquidaciones.
- Diferencias posibles: estado (aquí cobrado o reembolsado y allí no pagado, o al revés), importe, pago sin asiento, asiento con otro importe, consulta fallida. Los pagos `duplicado` se excluyen.
- Guarda «cuadra» o «con diferencias» (una por día y pasarela). Con diferencias crea o renueva la alerta «Conciliación del {fecha}: N diferencia(s) en M pago(s)»; si el día vuelve a cuadrar, la borra. No avisa por push. Si la tarea falla entera, coordinación recibe la alerta de sistema «tareas fallidas».

### Qué hace finanzas («Finanzas» → «Conciliación con la pasarela»)

1. Cada mañana: «Actualizar ahora» y mirar la conciliación de ayer: «✓ Cuadra» o «⚠ Con diferencias», con los pagos revisados.
2. Con diferencias: revisar cada pago en la pasarela («Pago: {id}»). Consulta fallida → repetir el día con «Repetir la conciliación de un día» → «Conciliar ese día» (sustituye el resultado anterior). Diferencia real → reembolso, aviso a la pasarela o ajuste.
3. Pago `duplicado` (segundo cobro de la misma solicitud): pedir el reembolso del segundo cobro.
4. **Ajustes:** el libro es inmutable y no hay pantalla ni ruta para un asiento de ajuste manual; anotarlo y avisar al administrador (ver «Lo que falta»).
5. Las «Alertas sin ver» no se pueden marcar como vistas (D-61): se acumulan; ahí salen también SOS, incidencias críticas y retrasos.

En el piloto la pasarela es simulada y siempre cuadra. Con TropiPay (F1-18, bloqueado por las credenciales de sandbox) falta comprobar si el importe de sus movimientos es bruto o neto (D-31): hasta entonces puede dar diferencias de importe que no lo son.

## 5. Liquidación semanal a prestadores

### Reglas

- Las ganancias con tarjeta se anotan en el check-out y quedan **retenidas 48 h** (constante del libro; la clave `operacion.retencionSaldoHoras` todavía no se lee, D-30). La compensación por cancelación queda disponible en el acto.
- Comisión: la menor que corresponda de `comision` (general 20 %, desde el 4.º servicio con el mismo cliente 15 %, planes 12 %), redondeada al centavo. **Pendiente de decisión de Max.**
- Efectivo: la comisión de un cobro en efectivo confirmado es **deuda** del prestador. Con 50 USD o más de deuda (`efectivo.limiteDeudaPrestadorUsd`) el motor deja de ofrecerle servicios en efectivo (los de tarjeta sí); el prestador lo ve en su saldo.
- Liquidable = disponible − deuda (mínimo 0). Al liquidar, la deuda se compensa con lo disponible y se paga el resto.
- Una liquidación por prestador y semana (clave `liquidacion:<lunes>:<prestador>`); la semana es la de La Habana, con clave el lunes. No hay día fijo ni mínimo de pago, ni liquidación en bloque (D-62).

### Qué hace finanzas («Finanzas» → «Liquidaciones de la semana»)

1. «Actualizar ahora». Cada prestador muestra «Por pagar», «Retenido 48 h», «Disponible», «Deuda de efectivo» y uno de: «A pagar ahora: X», «✓ Liquidada esta semana» o «Nada que pagar todavía».
2. «Liquidar {importe}» → «¿Pagar {importe} a {nombre}? …» → «Sí, pagar». Respuesta: «Pagado a {nombre}: {pagado}; deuda de efectivo compensada: {compensado}.» Repetir no paga dos veces.
3. **Hacer el pago real fuera del sistema.** El botón solo anota el asiento (D-43): la transferencia o la entrega en efectivo se hacen aparte y el sistema no guarda método ni referencia todavía. Anotar la referencia fuera (hoja de finanzas) hasta que exista el campo.
4. «Descargar el comprobante (PDF)» y entregarlo al prestador (también lo puede bajar él). El pie dice «Pendiente de validación legal como justificante fiscal». «Certificado de ingresos {año} (PDF)» cuando lo pida.
5. Se audita `liquidar` (solo el administrador lo ve).

### Cobros en efectivo (coordinación)

- El cobro nace cuando el prestador lo registra (`POST /turnos/:id/efectivo`) y el cliente responde conforme (`POST /turnos/:id/efectivo/respuesta`): entonces se anota la deuda de la comisión. No conforme → disputa.
- «Cobros en efectivo sin confirmar» lista los pendientes con «… llama al cliente.», el turno y la solicitud: llamar al cliente y registrar su respuesta con «El cliente confirma el pago» (la comisión pasa a deuda de la prestadora) o «El cliente no está conforme» → «Qué dice el cliente» (3 a 500 caracteres) → «Abrir la disputa» (la solicitud pasa a `en_disputa`). Se audita `confirmar_efectivo` o `disputar_efectivo` (F1-47).

## Lo que falta (huecos encontrados al revisar)

Por orden de impacto en el piloto. Ninguno se arregla en F1-44 (es un trabajo de documentación); quedan para F1-46 en la cola.

1. ~~**La app del prestador no confirma ni cancela turnos.**~~ Resuelto en F1-46 (D-92): la agenda muestra «Pendiente de confirmar: confírmalo antes de las …», el botón «Confirmar turno» y «No puedo ir» con el motivo (enfermedad y emergencia no penalizan) y un detalle opcional. Van directos a la API, sin la cola sin conexión: sin red, la app lo dice y la prestadora debe llamar a la coordinación, que puede confirmar con `POST /prestadores/yo/turnos/:id/confirmar` desde su sesión o asignar a menos de 3 h. La app debe estar actualizada en el teléfono (no sale con el despliegue del VPS, sino con el APK).
2. **Cobro en efectivo:** desde F1-46 (D-92) la casilla «Cobré el servicio en efectivo» del check-out pide la moneda (USD o CUP) y, al sincronizar el check-out, la app llama a `POST /turnos/:id/efectivo`: nace el cobro pendiente de respuesta del cliente. Si la API lo rechaza (por ejemplo, `turno_no_es_efectivo` o una moneda no admitida), el check-out queda hecho y la app muestra «el cobro en efectivo no se registró: llama a la coordinación». Desde F1-47 la coordinación registra la respuesta del cliente desde «Cobros en efectivo sin confirmar».
3. ~~**Coordinación no ve las alertas de operaciones.**~~ Resuelto en F1-47 (D-95): «Monitor» → «Alertas sin ver» con «Marcar vista» (`GET /panel/alertas`, `POST /panel/alertas/:id/vista`: coordinación y soporte ven SOS, incidencias críticas y retrasos; finanzas, la conciliación; administración, todas) y la tarjeta «Incidencias abiertas» con las que siguen sin resolver. Las alertas no se refrescan con sonido ni notificación del navegador: hay que tener el monitor abierto.
4. **Sin pantalla:** cerrar una disputa, asiento de ajuste manual, crear una incidencia desde el panel y la revisión de notas menores de 3. (Marcar no presentado, sustituciones, turnos escalados, alertas de retraso y el código de llegada tienen pantalla desde F1-47.)
5. **El crédito al cliente no se descuenta** en ningún pago (ni el de sustitución ni el de regreso), y las penalizaciones del prestador solo se anotan. La resolución «Crédito» de una incidencia no tiene camino.
6. **Liquidación:** sin método ni referencia del pago externo; la auditoría va fuera de la transacción; la API deja crear una liquidación de 0 que solo compensa deuda; la deuda de efectivo solo baja por compensación (no se puede registrar que la pague en la oficina).
7. **Suspensión preventiva** no quita los turnos ya asignados y no hay ruta para desasignar antes del inicio. `incidenciaGraveAbierta` del motor está fija en falso.
8. **Configuración que no se lee:** `operacion.alertaRetrasoCheckInMin` y `operacion.retencionSaldoHoras` (se usan constantes de 15 min y 48 h).
9. El texto de «Incidencias» dice que un reembolso «necesita dos aprobaciones»; solo las necesita por encima de 30 USD.

## Pendiente de validación legal o de decisión de Max

- Números de emergencia (104, 105, 106) y protocolo: verificar antes del lanzamiento.
- Teléfono de la coordinación atendido durante los turnos, para que la app del prestador lo muestre cuando el SOS no llega por falta de red (D-93; hoy solo dice «llama a la coordinación»).
- Compensación al cliente y puntos de penalización por sustitución (D-45), umbral de doble aprobación de reembolsos (D-42), comisión, regla definitiva de efectivo y método de liquidación (especificación, «Decisiones pendientes del cliente»).
- Comprobante de liquidación como justificante fiscal: pendiente de validación legal.
- Qué datos se pueden pedir y guardar en una incidencia o un SOS: pendiente de validación legal.
