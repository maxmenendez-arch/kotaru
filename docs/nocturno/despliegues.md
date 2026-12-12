# Despliegues

Una línea por versión publicada. «Sana» = `api` healthy y `/api/v1/salud` con la versión nueva.

| Fecha (La Habana) | Versión               | Commit  | Trabajo                                                                                                                                  | Sana |
| ----------------- | --------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 2026-12-10 19:37  | 20261210-2157-99436a8 | 99436a8 | Arranque                                                                                                                                 | sí   |
| 2026-12-10 21:36  | 20261211-0130-bb8d511 | bb8d511 | F1-02, F1-04, F1-05, F1-06, F1-07, F0-02, F0-04 (sesión de la tarde)                                                                     | sí   |
| 2026-12-10 22:55  | 20261211-0136-8935085 | 8935085 | F1-03 (sesión de la tarde)                                                                                                               | sí   |
| 2026-12-10 23:08  | 20261211-0305-cc3c4aa | cc3c4aa | F1-09, F1-10, F1-11 (sesión de la tarde; 671a9bf y cc3c4aa publicados juntos)                                                            | sí   |
| 2026-12-10 23:24  | 20261211-0320-9ce8926 | 9ce8926 | F1-15, F0-03 (sesión de la tarde; incluye d9e778c)                                                                                       | sí   |
| 2026-12-10 23:44  | 20261211-0339-8072d40 | 8072d40 | F1-16, F0-05, F0-06, F1-03b (sesión de la tarde; migraciones 0012-0013)                                                                  | sí   |
| 2026-12-10 23:54  | 20261211-0349-1d204a7 | 1d204a7 | F1-17, F1-19 (sesión de la tarde; migraciones 0014-0015)                                                                                 | sí   |
| 2026-12-11 00:31  | 20261211-0424-f033f3e | f033f3e | F1-18 (adaptador TropiPay; sigue la pasarela simulada)                                                                                   | sí   |
| 2026-12-11 01:00  | 20261211-0453-8a2af5b | 8a2af5b | F1-29 (web app de cliente 1; sesión con Max)                                                                                             | sí   |
| 2026-12-11 01:33  | 20261211-0521-1595b4a | 1595b4a | F1-20 (comisiones y efectivo; migración 0016)                                                                                            | sí   |
| 2026-12-11 01:53  | 20261211-0548-65f8c1f | 65f8c1f | F1-30 (web app de cliente 2: pedir y pagar)                                                                                              | sí   |
| 2026-12-11 02:29  | 20261211-0621-a8adae7 | a8adae7 | F1-32 (panel 1: acceso con 2FA, monitor, cola y alta por teléfono)                                                                       | sí   |
| 2026-12-11 02:49  | 20261211-0646-7e0053d | 7e0053d | F1-33 parcial (panel 2: explicación, asignación manual con motivo, configuración)                                                        | sí   |
| 2026-12-11 03:25  | 20261211-0719-7395365 | 7395365 | F1-33 (panel 2 completo: verificación de prestadores y catálogo)                                                                         | sí   |
| 2026-12-11 04:24  | 20261211-0816-e54e0b8 | e54e0b8 | F1-35 (app del prestador 1: `GET /prestadores/yo/agenda` en la API)                                                                      | sí   |
| 2026-12-11 04:51  | 20261211-0844-642c90f | 642c90f | F1-21 (cancelaciones con reembolso y compensación; reembolsos con doble aprobación)                                                      | sí   |
| 2026-12-11 05:29  | 20261211-0921-ffe6cfe | ffe6cfe | F1-22 (conciliación diaria con alertas, liquidación semanal, comprobante y certificado PDF)                                              | sí   |
| 2026-12-11 05:48  | 20261211-0945-5be3fc0 | 5be3fc0 | F1-23 (notificaciones por dos canales: outbox, reintentos, plantillas es/en y métricas)                                                  | sí   |
| 2026-12-11 06:28  | 20261211-1021-d7d6a74 | d7d6a74 | F1-24 (confirmación previa 24/3 h y sustitución urgente con compensación y penalización)                                                 | sí   |
| 2026-12-11 05:53  | 20261211-1045-6256f46 | 6256f46 | F1-25 (check-in con código e idempotencia, alerta de retraso, check-out, confirmación y horas extra)                                     | sí   |
| 2026-12-11 07:28  | 20261211-1120-9fd9fd8 | 9fd9fd8 | F1-26 (bitácora de cuidados: plantillas, cifrado, sincronización idempotente, familia y PDF)                                             | sí   |
| 2026-12-11 09:30  | 20261211-1319-b9071ab | b9071ab | F1-27 (chat por turno con filtro anti-contacto, registro sin sanción y dirección con plazo)                                              | sí   |
| 2026-12-11 10:28  | 20261211-1420-5cd148c | 5cd148c | F1-28 (incidencias con plazos y suspensión preventiva, SOS con alerta a coordinación, calificaciones mutuas)                             | sí   |
| 2026-12-11 11:25  | 20261211-1518-6b62d7f | 6b62d7f | F1-31 parcial (seguimiento: ficha del prestador sin teléfono, código de llegada y SOS en la web del cliente)                             | sí   |
| 2026-12-11 12:25  | 20261211-1618-930124a | 930124a | F1-31 parcial (seguimiento 2: chat del turno y confirmar el check-out en la web del cliente)                                             | sí   |
| 2026-12-11 13:23  | 20261211-1716-aed35a0 | aed35a0 | F1-31 parcial (seguimiento 3: calificar el turno terminado y reportar un problema en la web del cliente)                                 | sí   |
| 2026-12-11 14:25  | 20261211-1818-b704d21 | b704d21 | F1-31 parcial (seguimiento 4: bitácora de cuidados con su aviso y el PDF en la web del cliente)                                          | sí   |
| 2026-12-11 15:31  | 20261211-1919-efddf9c | efddf9c | F1-31 parcial (seguimiento 5: «Volver a pedir a [nombre]» con el favorito en la solicitud guiada)                                        | sí   |
| 2026-12-11 16:29  | 20261211-2022-e8a3b8b | e8a3b8b | F1-31 parcial (seguimiento 6: recorrido de extremo a extremo de la clienta; el check-out suma los servicios completados, migración 0026) | sí   |
| 2026-12-11 17:25  | 20261211-2118-55e07bc | 55e07bc | F1-31 hecho (seguimiento 7: propina como pago aparte íntegro al prestador, migración 0027)                                               | sí   |
| 2026-12-11 18:34  | 20261211-2225-a83f05c | a83f05c | F1-34 parcial (panel 3, parte 1: indicadores clave con sus metas en la API y en la pestaña «Indicadores»)                                | sí   |
| 2026-12-11 19:32  | 20261211-2318-027e216 | 027e216 | F1-34 parcial (panel 3, parte 2: pestaña «Incidencias»: lista, detalle, tomar, nota y resolver)                                          | sí   |
| 2026-12-11 20:30  | 20261212-0019-967c977 | 967c977 | F1-34 parcial (panel 3, parte 3: pestaña «Finanzas»: reembolsos con doble aprobación y efectivo sin confirmar)                           | sí   |
| 2026-12-11 21:25  | 20261212-0117-7ce274d | 7ce274d | F1-34 parcial (panel 3, parte 4: conciliación con la pasarela y alertas sin ver en «Finanzas»)                                           | sí   |
| 2026-12-11 22:28  | 20261212-0218-071edf4 | 071edf4 | F1-34 parcial (panel 3, parte 5: liquidaciones de la semana en «Finanzas», con comprobante y certificado en PDF)                         | sí   |
| 2026-12-11 23:29  | 20261212-0320-6146cf7 | 6146cf7 | F1-34 hecho (panel 3, parte 6: pestaña «Auditoría» y `GET /auditoria` con datos sensibles tapados y hash comprobado)                     | sí   |
