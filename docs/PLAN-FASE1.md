# enfermera24 · Entendimiento, supuestos, riesgos y plan de la fase 1

Respuesta al apartado «Antes de escribir código» de la especificación (`docs/especificacion.md`). Max pidió la menor intervención posible, así que el plan no espera aprobación: se ejecuta en las pasadas nocturnas y él puede corregir el rumbo en cualquier momento editando `docs/nocturno/cola.json` o pidiéndolo en el chat.

## 1. El producto en 10 líneas

1. enfermera24 es un marketplace gestionado de LEHA, S.U.R.L. que conecta familias con enfermeras, enfermeros y cuidadores verificados en Cuba.
2. Solo ofrece servicios autorizados (cuidados básicos de enfermería y cuidado de personas); cada servicio guarda su base legal y no se activa sin ella.
3. Quien paga (a menudo en Miami o Madrid) es distinto de quien recibe el cuidado (en Cuba, quizá sin teléfono propio).
4. La familia pide en menos de 3 minutos, con precio cerrado, y paga con tarjeta vía TropiPay; el efectivo es la excepción y genera deuda de comisión.
5. La plataforma, no el más rápido, decide quién trabaja: filtra, ordena por menos horas recibidas y ofrece a una persona cada vez, con tiempo límite.
6. El servicio es verificable: confirmación previa, check-in con código, bitácora sin conexión, check-out y calificación mutua.
7. Gana dinero con comisión, planes prepagados y membresía, mientras el cliente siga reservando dentro.
8. El riesgo central es la desintermediación: todo debe hacer que volver sea más fácil, seguro y barato que el trato directo.
9. Debe funcionar con datos caros, apagones, avisos push que no llegan, tiendas restringidas y pagos internacionales limitados.
10. Cinco superficies (sitio, web app, app cliente, app prestador, panel) sobre una sola API que es la única que decide.

## 2. Supuestos (decididos y registrados en DECISIONES.md)

- Piloto en La Habana con 20 a 30 prestadores; USD como moneda base y tasa CUP manual.
- Valores iniciales de la especificación para comisión (20/15/12 %), efectivo (≤ 24 h y ≤ 60 USD), equidad (igualdad de horas), sustitución (3 h) y cancelación.
- El código vive en la rama `enfermera24` del repositorio público `kotaru` (decisión de Max, 10/12/2026). Nada secreto entra al repositorio.
- El piloto corre en el VPS de vigía (1 vCPU, 4 GB), compartido; la especificación recomienda 2 vCPU y 8 GB.
- Mientras no haya claves de TropiPay ni proveedor de SMS, se usan proveedores simulados detrás de las mismas interfaces.
- El sitio queda privado (contraseña y fuera de buscadores) hasta que el abogado revise los textos públicos.

## 3. Dudas (no bloquean; se resuelven con valores configurables)

- Figura legal del prestador y si la plataforma puede cobrar en su nombre (pendiente de validación legal).
- Método de liquidación a prestadores en Cuba.
- Proveedor de SMS que entregue en Cuba con buena tasa; si WhatsApp es viable como tercer canal.
- Qué tarjetas acepta TropiPay en la práctica, en especial las emitidas en EE. UU.
- Entidad y país para las cuentas de Apple, Google y Expo.

## 4. Riesgos

| Riesgo                                                        | Impacto | Mitigación en el plan                                                                                          |
| ------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| Marco legal y textos públicos                                 | Alto    | Sitio privado, catálogo con base legal obligatoria, textos editables desde el panel                            |
| Desintermediación                                             | Alto    | Pago desde el exterior, sustitución, bitácora, comisión decreciente y filtro de chat desde la fase 1           |
| Falta de prestadores al arrancar                              | Alto    | Alta de prestadores y verificación en la fase 1; garantía de horas configurable                                |
| Código público                                                | Medio   | Sin secretos en el repo; los secretos los genera y guarda el propio VPS (D-13)                                 |
| VPS pequeño y compartido con vigía                            | Medio   | Límites de memoria por contenedor, sitio estático, un solo proceso de API; subir de plan antes del piloto real |
| Pasarela no disponible o claves pendientes                    | Alto    | Interfaz `PaymentProvider` con simulador; sandbox en cuanto Max tenga cuenta                                   |
| Avisos que no llegan a Cuba                                   | Medio   | Push + SMS para eventos críticos, consulta de estado al abrir la app                                           |
| Compilar el APK necesita cuenta de Expo o dominios permitidos | Medio   | El código se escribe de noche; la compilación queda para cuando Max abra la cuenta                             |

## 5. Plan de la fase 1

La cola completa, con criterios de aceptación por trabajo, está en `docs/nocturno/cola.json` (`pnpm cola estado`). Resumen por bloques:

1. **Bases (F0):** monorepo con calidad, datos de prueba de La Habana, sistema de diseño, textos en dos idiomas, página de diagnóstico de conectividad para probar desde Cuba, prototipo navegable.
2. **Identidad y datos (F1-A):** código de un solo uso, tokens, roles, 2FA para el panel, pacientes con datos de salud cifrados, familia y acceso por relación.
3. **Oferta (F1-B):** catálogo con base legal, precios y cancelación, configuración auditada, alta y verificación de prestadores, disponibilidad.
4. **Asignación (F1-C):** máquina de estados, filtros con motivo, turno justo, oferta secuencial con BullMQ, favorito y exclusión, concurrencia sin doble asignación, simulación de equidad.
5. **Dinero (F1-D):** `PaymentProvider` (simulado y TropiPay sandbox), libro de doble entrada, efectivo con reglas, comisión por fidelidad, conciliación y liquidación asistida.
6. **Servicio (F1-E):** avisos por dos canales, confirmación previa y sustitución, check-in/out, bitácora sin conexión, chat con filtro, calificaciones, incidencias y SOS.
7. **Superficies (F1-F):** web app de cliente (PWA), panel de operaciones, app Android del prestador con Expo.
8. **Cierre (F1-G):** seguridad (modelo de amenazas, cabeceras, límites), copias de seguridad, observabilidad, procedimientos de operación y las pruebas de aceptación de la fase 1.

### Criterios de aceptación de la fase 1 (de la especificación)

- Un cliente nuevo pide y paga en menos de 3 min con 3G simulada.
- El motor supera la simulación de equidad (1.000 solicitudes, 50 prestadores, diferencia ≤ 15 %).
- Cero dobles asignaciones con 100 ofertas simultáneas.
- Un pago solo se marca como cobrado tras la confirmación del servidor.
- La bitácora funciona 24 h sin conexión y sincroniza sin duplicados.
- Prueba de seguridad sin hallazgos críticos ni altos abiertos.
