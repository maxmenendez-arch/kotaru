> **Nota del 10/12/2026.** Max pidió la menor intervención posible: el entendimiento, los supuestos, los riesgos y el plan de la fase 1 están en `docs/PLAN-FASE1.md` y se ejecutan sin esperar aprobación, en las pasadas nocturnas (`docs/nocturno/PROCEDIMIENTO.md`).

# Prompt de desarrollo: enfermera24

Lee este documento completo antes de empezar. Es la especificación del producto y tus instrucciones de trabajo. Responde primero con lo que pide el apartado "Antes de escribir código" y espera mi aprobación antes de programar.

## Datos del proyecto

| Dato | Valor |
| --- | --- |
| Nombre comercial | enfermera24 |
| Dominio | enfermera24.com (ya comprado) |
| Hosting | VPS de Hostinger (sitio web, API, PostgreSQL y Redis) |
| Empresa operadora | LEHA, S.U.R.L. |
| Servicios autorizados | Cuidados básicos de enfermería y cuidado de personas; vienen más en camino |
| Pasarela de pago | TropiPay (cuenta de empresa y claves de API pendientes; usa el sandbox mientras tanto) |
| Ciudad piloto | La Habana (propuesta) |
| Moneda base | USD, con precio de referencia en CUP |
| Comisión de la plataforma | Configurable; propuesta inicial 20 % |
| Efectivo | Solo servicios de un día o menos; regla configurable desde el panel |

## Rol de la IA y producto

Construye enfermera24: un marketplace gestionado que conecta a familias con enfermeras, enfermeros y cuidadores verificados en Cuba, asigna el servicio de forma automática y justa, y gana dinero mientras el cliente siga reservando dentro de la plataforma. Solo ofrece servicios autorizados: cuidados básicos de enfermería y cuidado de personas. El catálogo crece a medida que se autorizan nuevos servicios.

### Tu rol

Actúa como un equipo senior completo: product manager con experiencia en marketplaces de servicios a domicilio y salud, arquitecto de software, líder técnico web y móvil, especialista en seguridad de datos de salud y diseñador UX para personas mayores y conexiones lentas.

Antes de escribir código:

1. Resume tu entendimiento del producto en 10 líneas.
2. Lista supuestos, dudas y riesgos.
3. Propón el plan detallado de la fase 1 y espera aprobación.

Cuando algo no esté definido, toma la decisión más razonable, hazla configurable si puede cambiar y regístrala en `docs/DECISIONES.md`. Nunca inventes requisitos legales: márcalos como "pendiente de validación legal".

### Visión

Una familia, esté en Cuba o en el exterior, pide en menos de 3 minutos una enfermera, un enfermero o un cuidador para su familiar: indica fecha, duración, tipo de servicio y si prefiere mujer u hombre. La plataforma descarta a quien no cumple, asigna por turno justo, garantiza sustitución si alguien falla y mantiene a la familia informada con una bitácora del cuidado.

### Modelo de negocio

- **Comisión por servicio** (configurable; propuesta inicial 20 %) sobre el precio que paga el cliente.
- **Planes prepagados** de 7, 15 y 30 días con descuento, pagados por adelantado con tarjeta.
- **Membresía familiar** mensual opcional: prioridad, sustitución garantizada, bitácora completa y descuentos.
- **Riesgo central: la desintermediación.** Tras la primera noche, cliente y prestador intercambian teléfonos y la siguiente vez contratan por fuera. Toda decisión de producto debe hacer que volver a la plataforma sea más fácil, más seguro y más rentable para ambos que el trato directo (ver "Retención y anti-desintermediación").

### Actores

Separa siempre a quien paga de quien recibe el cuidado: el pagador suele vivir en Miami o Madrid y el paciente en Cuba.

| Actor | Quién es | Qué hace |
| --- | --- | --- |
| Cliente pagador | Familiar en Cuba o en el exterior | Crea solicitudes, paga, sigue el servicio, califica |
| Paciente | Persona que recibe el cuidado, en Cuba | Puede no tener app; su perfil lo gestiona el cliente |
| Familiar observador | Otros familiares invitados | Ven bitácora y avisos; no pagan ni piden |
| Prestador | Enfermera, enfermero o cuidador verificado | Declara disponibilidad, acepta ofertas, registra el servicio, cobra |
| Coordinador de operaciones | Personal de la plataforma | Supervisa asignaciones, sustituciones e incidencias |
| Verificador | Personal de la plataforma | Revisa documentos y entrevista a prestadores |
| Soporte | Personal de la plataforma | Atiende reclamos, reembolsos y disputas |
| Administrador | Dirección | Configura precios, reglas, comisiones, zonas y permisos |

## Diseño para Cuba

La plataforma debe funcionar con datos móviles caros e intermitentes, apagones frecuentes, pagos internacionales limitados y tiendas de apps restringidas. Diseña para ese contexto desde el primer día, no como adaptación posterior. El marco legal tiene su propia sección (Cumplimiento) y condiciona el catálogo de servicios.

### Conectividad y datos

- Primera carga de la web app por debajo de 300 KB comprimidos (objetivo); imágenes en WebP o AVIF, carga diferida.
- **Offline-first en la app del prestador:** check-in, bitácora y check-out funcionan sin conexión y se sincronizan después, con cola local, reintentos e idempotencia.
- Modo ahorro de datos: sin fotos ni mapas por defecto.
- Tolerancia a latencia alta: timeouts largos, reintentos con espera creciente y estados visibles ("pendiente de envío", "enviado").
- Direcciones al estilo cubano como dato principal ("Calle 23 e/ L y M, Vedado, Plaza de la Revolución"), con provincia, municipio, reparto y punto de referencia. Coordenadas opcionales. Mapas sobre OpenStreetMap con teselas en caché, sin depender de Google Maps.
- Algunos servicios en la nube bloquean el tráfico desde Cuba. Prueba cada dependencia (hosting, CDN, mapas, SMS, push, analítica, pasarela) desde una conexión cubana antes de elegirla y documenta el resultado.

### Apagones y fiabilidad

- Los avisos push pueden no llegar a teléfonos en Cuba. Todo evento crítico (asignación, cambio, cancelación, emergencia) sale por push y por SMS; WhatsApp como tercer canal si se valida su uso.
- La app consulta el estado al abrirse, sin depender solo del push.
- El prestador confirma asistencia antes de cada turno (por defecto 3 h antes; configurable). Sin confirmación, se activa la sustitución.
- Sin rastreo GPS continuo: ubicación solo en check-in y check-out, para ahorrar batería y por privacidad.

### Pagos y moneda

- Precios en USD con referencia en CUP. La tasa de cambio la fija el administrador; nunca se toma de fuentes informales automáticamente.
- Tarjeta internacional vía TropiPay. Prueba y documenta qué tarjetas acepta (emisor y país), en especial las emitidas en EE. UU., y muestra un mensaje claro con alternativa si una es rechazada.
- Efectivo en USD o CUP solo donde la regla lo permita (ver sección Pagos).

### Distribución de las apps

- **Android:** Apklis, la tienda oficial cubana, como canal principal en la isla; Google Play para la diáspora; y APK firmado descargable desde el sitio web.
- **iOS:** App Store, pensada sobre todo para el pagador en el exterior. Las cuentas de desarrollador de Apple y Google deben abrirse a nombre de una entidad en un país donde esos programas estén disponibles: verifícalo antes de fijar fechas de lanzamiento.
- **PWA instalable** como respaldo para quien no pueda instalar desde ninguna tienda.
- Actualizaciones por aire (OTA) para correcciones rápidas, dentro de las políticas de cada tienda.

### Usuarios e idioma

- Español de Cuba por defecto e inglés para pagadores del exterior; internacionalización desde el inicio.
- Accesible para personas mayores: letra y botones grandes, una decisión por pantalla, alto contraste.
- Canal asistido: el cliente puede llamar o escribir a un coordinador, que crea la solicitud en su nombre desde el panel.
- Teléfonos cubanos (+53) y extranjeros, verificados por código de un solo uso.

## Plataformas y entregables

Un solo backend y un monorepo compartido sirven cinco superficies. Cliente y prestador tienen apps móviles separadas (como Uber y Uber Driver) para simplificar cada experiencia y cada ficha de tienda; si propones unirlas, justifícalo.

| # | Superficie | Para quién | Tecnología propuesta | Funciones clave |
| --- | --- | --- | --- | --- |
| 1 | Sitio web público | Visitantes, buscadores, diáspora | Next.js, páginas estáticas | Qué es, servicios y precios, cómo funciona, garantías, preguntas frecuentes, alta de prestadores, descarga de apps, legales |
| 2 | Web app de cliente (PWA) | Clientes desde cualquier navegador | Next.js, rutas autenticadas | Pedir, pagar, seguir el servicio, bitácora, historial, favoritos, familia |
| 3 | App de cliente | Clientes en Android e iOS | React Native con Expo | Lo mismo que la web app, más avisos y acceso biométrico |
| 4 | App de prestador | Enfermeras, enfermeros y cuidadores | React Native con Expo | Disponibilidad, ofertas, agenda, check-in y check-out, bitácora sin conexión, ganancias, documentos |
| 5 | Panel de operaciones | Coordinadores, verificadores, soporte, administración | Next.js, acceso restringido con 2FA | Cola de solicitudes, asignaciones, sustituciones, verificación, disputas, finanzas, configuración, auditoría |

### Entregables técnicos del monorepo

- `apps/web` (sitio público y web app), `apps/admin`, `apps/mobile-cliente`, `apps/mobile-prestador`, `services/api`, `services/worker`.
- `packages/`: cliente de API tipado, esquemas de validación compartidos, textos e idiomas, sistema de diseño con componentes y tokens.
- Marca provisional con tokens de color y tipografía reemplazables; el nombre (enfermera24) sale siempre de la configuración, nunca escrito a mano en el código.

## Flujos y catálogo de servicios

El cliente pide en cinco pantallas con precio cerrado, la plataforma asigna, el prestador ejecuta con check-in, bitácora y check-out, y el cliente vuelve a pedir con un toque.

### Catálogo (todo configurable desde el panel)

| Categoría | Ejemplos | Quién puede prestarlo | Estado inicial |
| --- | --- | --- | --- |
| Cuidados básicos de enfermería | Signos vitales, control y administración de la medicación indicada, curas sencillas, cuidado posoperatorio básico, higiene y movilización del paciente encamado | Enfermera o enfermero con título verificado | Activo |
| Acompañamiento y cuidado | Acompañante nocturno en hospital, cuidado de adulto mayor en casa, acompañamiento a consultas, ayuda con higiene, alimentación y movilidad | Cuidador certificado, enfermera o enfermero | Activo |
| Nuevos servicios autorizados | Se incorporan a medida que se autoricen | Quien tenga la certificación que exija cada servicio | Se añaden desde el panel con su autorización registrada |

La lista exacta de servicios la fija la empresa según sus autorizaciones. El catálogo se administra desde el panel: cada servicio guarda su autorización y se activa o se añade sin tocar código.

Modalidades: visita puntual (1 a 3 h), turno de 8, 12 o 24 h (día o noche), plan de 7, 15 o 30 días con turnos recurrentes, y servicio urgente (en pocas horas, con recargo) o programado.

### Datos de la solicitud

- **Paciente** (nuevo o guardado): nombre, edad, sexo, movilidad, peso aproximado, estado general, alergias, medicación en texto libre, notas, contacto de emergencia.
- **Lugar:** domicilio u hospital (nombre, sala, cama) con dirección cubana completa.
- **Tipo de servicio** del catálogo.
- **Fecha, hora de inicio y duración**, o calendario del plan.
- **Sexo del prestador:** mujer, hombre o indiferente.
- **Requisitos extra:** experiencia con demencia, encamados o pediatría; capacidad de movilizar peso; no fumador; idioma.
- **Prestador favorito** (opcional): alguien que ya atendió al paciente.
- **Forma de pago:** tarjeta primero; efectivo solo si la regla lo permite.
- **Resumen** con precio cerrado y política de cancelación antes de confirmar.

### Flujo del cliente

1. Registro con teléfono o email y código de un solo uso; alta de pacientes; invitación a familiares observadores.
2. Solicitud guiada, una decisión por pantalla, con precio al instante.
3. Pago con tarjeta, o elección de efectivo si aplica; la solicitud pasa a "buscando prestador".
4. Aviso de asignación: nombre, foto, calificación, experiencia y verificaciones. Nunca el teléfono.
5. Durante el servicio: check-in visible, bitácora, chat interno y botón de incidencia.
6. Al terminar: resumen, calificación, propina opcional y botón "Volver a pedir a [nombre]".

### Flujo del prestador

1. Alta desde web o app: datos, documentos (título, carné de identidad, foto), referencias; entrevista y capacitación en normas de la plataforma.
2. Tras la aprobación configura municipios, servicios que presta y disponibilidad semanal con bloqueos.
3. Recibe ofertas con tiempo límite; acepta o rechaza con motivo.
4. Confirma asistencia antes del turno. Hace check-in con ubicación y un código de 4 dígitos que muestra la app del cliente.
5. Registra la bitácora, hace check-out y ve sus ganancias y pagos.

### Flujo de operaciones

- Monitor en tiempo real: solicitudes sin asignar, turnos sin confirmar, check-ins tardíos, incidencias abiertas.
- Asignación manual con motivo obligatorio, siempre auditada.
- Alta de solicitudes por teléfono en nombre del cliente.

### Estados de una solicitud

Camino normal: borrador → pendiente de pago → buscando prestador → ofertada → asignada → confirmada → en curso → completada → calificada.

Desvíos: cancelada (por cliente o por plataforma, con regla de reembolso), no presentado (dispara sustitución), sin cobertura (nadie disponible: aviso y reembolso), en disputa, reembolsada. Impleméntalo como máquina de estados explícita en el backend, con cada transición registrada.

## Asignación justa

La plataforma decide quién recibe cada trabajo, no el más rápido en tocar la pantalla: primero descarta a quien no cumple, después ofrece el trabajo a quien menos horas ha recibido, de uno en uno y con tiempo límite. Nunca se publica una oferta a todos a la vez.

Flujo: solicitud pagada → filtros (cada descarte queda registrado con su motivo) → orden por turno justo → oferta a una sola persona con tiempo límite → si acepta, queda asignada y se guarda la explicación; si rechaza o no responde, pasa al final del ciclo y se ofrece al siguiente → tras 5 ofertas sin éxito, decide un coordinador con motivo auditado.

Rechazar no da ventaja: quien rechaza pasa al final del ciclo, y tras 5 ofertas sin éxito decide un coordinador con motivo auditado.

### Paso 1: filtros obligatorios

Queda fuera quien no cumpla cualquiera de estas condiciones:

- Cuenta activa, verificada y con documentos vigentes.
- Habilitado para ese tipo de servicio, con la certificación que el servicio exige (título verificado para los cuidados de enfermería).
- Sexo coincidente con la preferencia del cliente, salvo "indiferente".
- Cubre el municipio del servicio o está dentro de la distancia máxima.
- Disponible en todo el intervalo, sin solapes y con descanso mínimo entre turnos (por defecto 8 h tras un turno de 12 h o más) y sin superar el máximo semanal de horas.
- Cumple los requisitos extra que el cliente marcó como obligatorios.
- No bloqueado por ese cliente ni con una incidencia grave abierta.
- Calificación igual o superior al mínimo (por defecto 4,0 tras 5 servicios; los nuevos están exentos durante su periodo de prueba).
- Deuda de comisiones en efectivo por debajo del límite.

### Paso 2: orden por turno justo

Entre los que pasan el filtro, la lista se ordena así:

1. **Menos horas asignadas en los últimos 30 días** primero. Se cuentan horas, no trabajos, para que un turno de 24 h no pese igual que una visita de 1 h.
2. Empate: más tiempo desde su última asignación.
3. Empate: menor distancia al servicio.
4. Empate: sorteo con semilla registrada, para poder reproducirlo.

Un prestador nuevo entra con la mediana de horas del grupo, no con cero, para que no acapare todos los trabajos al llegar. El administrador puede activar un modo alternativo "proporcional a la disponibilidad": horas asignadas divididas entre horas disponibles declaradas.

La calidad no da prioridad: funciona como suelo (filtro de calificación mínima). Así se mantiene la equidad y se protege al cliente.

### Paso 3: oferta secuencial

- Se ofrece al primero de la lista con tiempo límite: 10 min si es urgente, 60 min si es programado con más de 24 h de antelación (configurable).
- Si acepta, queda asignado. Si rechaza o no responde, pasa al siguiente.
- Rechazar o dejar vencer una oferta consume su turno en el ciclo (pasa al final), aunque no suma horas. Con 3 rechazos sin motivo válido en 30 días se revisa su cuenta; los motivos válidos (enfermedad, emergencia) no penalizan.
- Si nadie acepta tras 5 ofertas, o faltan menos de 2 h para el inicio, la solicitud escala al coordinador con alerta.
- Planes de varios días: cada turno se asigna con este mismo motor, pero quien acepta el primer turno tiene preferencia en los siguientes del mismo plan para dar continuidad. Turnos de más de 12 h al día requieren dos o más prestadores en rotación.

### Excepciones controladas

- **Favorito:** si el cliente pide a alguien que ya lo atendió y está disponible, recibe la oferta primero. Sus horas cuentan igual en el índice. Esta excepción es clave para la retención: la continuidad ocurre dentro de la plataforma.
- **Asignación manual:** el coordinador puede asignar directamente con motivo obligatorio. Queda auditada y aparece en el informe de equidad.
- **Exclusión:** el cliente puede pedir no volver a recibir a un prestador.

### Pseudocódigo de referencia

```
candidatos = prestadores.filter(p => cumpleFiltros(p, solicitud))
si solicitud.favorito ∈ candidatos: ofrecer primero al favorito
orden = candidatos.ordenarPor(
  horasAsignadas(últimos 30 días) asc,
  fechaÚltimaAsignación asc,
  distancia asc,
  sorteo(semillaRegistrada))
para p en orden (máximo 5 ofertas):
  respuesta = ofrecer(p, tiempoLímite)
  si respuesta == aceptada: asignar(p); registrar(); terminar
  registrarRechazo(p); moverAlFinalDelCiclo(p)
escalarACoordinador(solicitud)
```

### Transparencia y auditoría

- Cada asignación guarda candidatos evaluados, motivo de cada descarte, valores del índice, orden, ofertas enviadas y respuestas. El panel muestra esta "explicación de la asignación".
- El prestador ve en su app sus horas del mes frente a la media de la red, nunca su posición exacta en la cola.
- Informe mensual de equidad: reparto de horas entre prestadores elegibles y alerta cuando alguien elegible queda más de un 30 % por debajo de la media.
- Pruebas automáticas del motor: simulación de 1.000 solicitudes con 50 prestadores; la diferencia de horas entre el que más y el que menos recibe, con igual disponibilidad, no debe superar el 15 %.

## Retención y anti-desintermediación

No se puede impedir que cliente y prestador se hablen; hay que lograr que a los dos les convenga más seguir dentro. Implementa cuatro capas, en este orden de importancia: valor que solo da la plataforma, economía que premia volver, fricción al contacto directo y detección.

### Capa 1: valor que solo existe dentro

Para el cliente:

- **Pago desde el exterior.** La familia en Miami o Madrid no puede pagar en efectivo a la enfermera en La Habana; dentro de la plataforma sí. Es el mayor freno a la fuga: diseña el producto alrededor del pagador en el exterior.
- **Sustitución garantizada:** si el prestador no llega o cancela, otro en un plazo máximo (por defecto 3 h en La Habana), o reembolso más crédito.
- **Bitácora familiar** en tiempo real: check-in, signos vitales, medicación administrada, comidas, descanso, notas y fotos con consentimiento, visible para todos los familiares invitados.
- Verificación de prestadores, calificaciones, historial, soporte, gestión de incidencias y comprobantes de pago.
- **Continuidad:** "Volver a pedir a [nombre]" con un toque y planes recurrentes con el mismo equipo.

Para el prestador:

- Trabajo constante sin tener que buscar clientes.
- **Cobro garantizado** en pagos con tarjeta, y compensación si el cliente cancela tarde.
- Pagos puntuales y certificado de ingresos descargable.
- Protección frente a clientes abusivos: botón de incidencia, bloqueo y respaldo del coordinador.
- Capacitación, insignias y niveles visibles en su perfil.

### Capa 2: economía que premia quedarse

- **Comisión decreciente por fidelidad** para el prestador: cuanto más repite con el mismo cliente dentro de la plataforma, menos comisión paga (propuesta: 20 % general, 15 % desde el cuarto servicio con ese cliente, 12 % en planes). Reduce lo que gana saliéndose.
- Bono mensual por horas completadas sin incidencias y buena calificación.
- Para el cliente: planes más baratos por día que los servicios sueltos, membresía familiar, créditos por referidos y crédito de regreso a partir del tercer servicio.
- **Tarifa de liberación:** si un cliente quiere contratar a un prestador de forma directa, puede hacerlo pagando una tarifa única publicada. La plataforma cobra la fuga en lugar de solo perderla. Requiere validación legal.

### Capa 3: fricción al contacto directo

- Nunca se muestran teléfonos, emails ni direcciones personales del prestador. Comunicación por chat interno y llamada dentro de la app (VoIP); número enmascarado solo si existe un proveedor viable para Cuba.
- El chat detecta teléfonos, emails y frases de contacto externo, los oculta con un aviso y registra el intento. No sanciona de forma automática.
- El prestador ve la dirección del paciente solo desde la asignación hasta 24 h después del servicio.
- Cláusula de no elusión en los términos del prestador (12 meses con clientes conocidos por la plataforma). Es una capa secundaria: su cumplimiento es difícil de exigir, así que las capas 1 y 2 deben bastar por sí solas.

### Capa 4: detección y recuperación

- Señales: cliente con 2 o más servicios con el mismo prestador que deja de pedir; prestador activo cuya disponibilidad cae de golpe; cancelaciones repetidas del mismo par cliente-prestador; intentos de contacto externo en el chat.
- Acciones: encuesta automática, oferta de regreso con crédito, llamada del coordinador y revisión del prestador con derecho a explicarse.
- Métricas: recompra a 30, 60 y 90 días, porcentaje de clientes con 2 o más servicios y fuga estimada por par cliente-prestador.

## Pagos, comisiones y liquidaciones

La tarjeta vía TropiPay aparece siempre primero y es la única vía para planes y membresías. El efectivo solo se ofrece en servicios cortos que cumplan una regla configurable, y genera una deuda de comisión del prestador que se descuenta de sus cobros con tarjeta.

### Orden en pantalla

1. Tarjeta de débito o crédito internacional, preseleccionada y destacada.
2. Efectivo al prestador al terminar el servicio, solo si la regla lo permite. Si no aplica, la opción no aparece y se explica por qué en una línea.

### Reglas de efectivo (editables desde el panel, sin tocar código)

| Regla | Valor inicial propuesto |
| --- | --- |
| Productos que admiten efectivo | Servicios de un día o menos: visita o turno de 8 a 24 h |
| Productos que exigen tarjeta por adelantado | Planes de 7, 15 y 30 días y membresías |
| Importe máximo en efectivo | 60 USD por servicio |
| Cliente nuevo pagando en efectivo | Permitido, con confirmación telefónica del coordinador |
| Moneda del efectivo | USD o CUP a la tasa del día fijada por el administrador |
| Pérdida del efectivo | Tras un no presentado o una cancelación tardía sin pagar |

### Pago con tarjeta

- Cobro al confirmar la solicitud mediante enlace de pago de la API de la pasarela. El pago se da por bueno solo con confirmación del servidor (notificación o consulta de estado), nunca solo por la redirección del navegador. La API de TropiPay requiere cuenta de empresa, ofrece entorno de pruebas (sandbox) y envía notificaciones firmadas con SHA256 que deben verificarse (ver Fuentes).
- La pasarela va detrás de una interfaz `PaymentProvider`, para añadir otras sin reescribir: pasarelas locales cubanas o una pasarela para la diáspora si se viabiliza.
- Idempotencia en cada operación, conciliación diaria automática y reembolsos totales o parciales desde el panel, con doble aprobación por encima de un umbral.
- La plataforma nunca ve ni guarda datos de tarjeta.

### Pago en efectivo

- En el check-out el prestador marca "cobrado en efectivo" y el cliente lo confirma en su app, o el coordinador por teléfono.
- La comisión queda como deuda del prestador y se descuenta sola de sus siguientes cobros con tarjeta. Si supera el límite (por defecto 50 USD), deja de recibir servicios en efectivo hasta saldarla.
- Cualquier discrepancia abre una disputa.

### Libro contable interno

- Doble entrada: cada movimiento (cobro, comisión, ganancia del prestador, propina, reembolso, ajuste, deuda de efectivo, liquidación) tiene su contrapartida.
- La propina va íntegra al prestador.
- Saldos del prestador: disponible, retenido (48 h tras el servicio para cubrir disputas) y deuda.

### Liquidaciones a prestadores

- Semanales por defecto, con comprobante. Método pendiente de definir: transferencia a cuenta en Cuba vía pasarela, saldo en la pasarela o efectivo en oficina.
- Retenciones fiscales según la normativa vigente, pendientes de validación.

### Precios y cancelaciones

- Tarifa base por servicio y franja (día o noche), recargos por urgencia y festivos, descuentos por plan y membresía. Precio cerrado antes de pagar.
- Cancelación propuesta: gratis hasta 24 h antes, 50 % entre 24 h y 3 h, 100 % con menos de 3 h. Parte de lo retenido compensa al prestador.

## Operación del servicio y calidad

Cada servicio es verificable de principio a fin: confirmación previa, check-in con código, bitácora, check-out y calificación mutua, con un protocolo claro para ausencias, incidencias y emergencias.

### Verificación de prestadores

- Identidad: carné de identidad y selfie, cotejados por un verificador.
- Formación: título de enfermería verificado para los cuidados de enfermería; certificado de la escuela de cuidadores u otra formación aceptada para el cuidado y acompañamiento.
- Certificado de antecedentes penales. Se guarda solo "verificado sí o no" y la fecha; el documento se borra tras la revisión. No frena la aprobación: quien se aprueba sin él tiene 90 días para presentarlo y, si no, deja de recibir ofertas nuevas hasta presentarlo (D-121, pendiente de validación legal).
- Dos referencias laborales, entrevista, prueba de conocimientos básicos y aceptación del código de conducta.
- Reverificación anual y aviso antes de que caduque cualquier documento.

### Antes del servicio

- Recordatorios al prestador 24 h y 3 h antes, con confirmación obligatoria. Sin confirmación, sustitución automática.
- El cliente recibe la ficha del prestador al asignarse.

### Check-in y check-out

- Check-in con ubicación y el código de 4 dígitos que muestra la app del cliente; si el paciente no tiene app, lo dicta el coordinador. Más de 15 min de retraso sin check-in alerta al coordinador y avisa al cliente.
- Check-out con horas reales, resumen y confirmación del cliente o un familiar.
- Horas extra: las pide el cliente en la app, las acepta el prestador y se cobran aparte.

### Bitácora de cuidados

- Plantillas por tipo de servicio: signos vitales, medicación administrada según indicación médica, curas, alimentación, higiene, sueño, movilidad, estado de ánimo, incidencias y notas. Fotos solo con consentimiento.
- Funciona sin conexión, se sincroniza después y se exporta a PDF.
- La plataforma no da consejo médico ni prescribe; la app lo dice de forma visible.

### Sustituciones

- Se activan por cancelación del prestador, falta de confirmación, no presentado, enfermedad o conflicto.
- El motor de asignación corre en modo urgente; el cliente recibe el nuevo nombre y la compensación que corresponda.
- La falta sin causa justificada queda registrada y penaliza al prestador.

### Emergencias

- Botón SOS en ambas apps: alerta inmediata al coordinador y acceso directo a los números de emergencia de Cuba (104 ambulancia, 105 bomberos, 106 policía; verificar antes del lanzamiento).
- Protocolo escrito: el prestador llama primero a emergencias. La plataforma no sustituye a los servicios de emergencia.

### Calificaciones

- Mutuas, de 1 a 5 con etiquetas. Se publican cuando ambos califican o a los 7 días, para evitar represalias.
- El prestador también califica al cliente, por su seguridad.
- Una nota menor de 3 abre revisión del coordinador.

### Incidencias y disputas

- Tipos: no presentado, retraso, trato inadecuado, daño o pérdida, cobro, seguridad y acoso.
- Tiempos de respuesta propuestos: 2 h para críticas y 24 h para el resto.
- Resolución con evidencias (bitácora, check-in, chat): reembolso, crédito, advertencia, suspensión o baja.
- Ante acoso o riesgo para la seguridad, suspensión preventiva inmediata mientras se investiga.

## Arquitectura técnica y modelo de datos

Monolito modular en TypeScript sobre PostgreSQL, con colas para tareas asíncronas y clientes web y móviles que comparten tipos. Empieza simple y separa servicios solo cuando la carga lo pida.

Esquema: sitio web, web app (PWA), app cliente, app prestador y panel → una sola API con la lógica de negocio (máquina de estados, motor de asignación, pagos y libro contable, bitácora, auditoría) → PostgreSQL con PostGIS, Redis con worker y almacenamiento de archivos cifrado; proveedores externos: TropiPay y avisos por SMS, push y email.

Las apps no deciden nada: asignación, pagos y permisos se resuelven en la API, que es la única que habla con la base de datos y con los proveedores externos.

### Stack propuesto

| Capa | Elección | Motivo |
| --- | --- | --- |
| Lenguaje | TypeScript en todo el proyecto | Tipos compartidos entre web, móvil y servidor |
| API | NestJS, REST con OpenAPI y WebSocket para tiempo real | Contrato tipado y documentación automática |
| Base de datos | PostgreSQL con PostGIS | Transacciones fuertes para pagos y asignación; zonas y distancias |
| Colas | Redis con BullMQ | Ofertas con tiempo límite, recordatorios, reintentos de SMS, conciliación |
| Web y panel | Next.js | Páginas estáticas para buscadores y PWA |
| Móvil | React Native con Expo (EAS Build y Updates) | Una base para Android e iOS; APK para Apklis |
| Datos sin conexión | SQLite local con cola de sincronización | Bitácora y check-in sin red |
| Archivos | Almacenamiento compatible con S3, cifrado, URLs firmadas de corta duración | Documentos y fotos protegidos |
| Notificaciones | Push, SMS y email detrás de `NotificationProvider` | Cambiar de proveedor sin reescribir |
| Infraestructura | Contenedores Docker, CDN, entornos dev, staging y producción | Todo en el VPS de Hostinger: sitio, API, PostgreSQL y Redis con Docker Compose, proxy inverso con TLS, firewall, SSH solo con llave y copias cifradas guardadas fuera del VPS. Para el piloto, 2 vCPU y 8 GB de RAM como referencia. Verificar el acceso desde Cuba |
| Observabilidad | Logs estructurados, métricas, trazas OpenTelemetry, alertas, captura de errores | Detectar fallos antes que el cliente |
| CI/CD | Pruebas, lint, escaneo de dependencias y migraciones automáticas | Entregas seguras y repetibles |

Si el constructor elegido prefiere Supabase, es aceptable para el MVP siempre que el motor de asignación y los pagos corran en el servidor y se apliquen políticas de seguridad por fila y auditoría.

### Módulos del backend

Identidad y acceso; usuarios; pacientes; prestadores y verificación; disponibilidad; catálogo y precios; solicitudes y turnos; motor de asignación; ejecución del servicio y bitácora; pagos y libro contable; liquidaciones; mensajería y notificaciones; calificaciones; incidencias y disputas; configuración y feature flags; auditoría; analítica.

### Principios

- Toda la lógica de negocio en el servidor; las apps solo muestran y capturan.
- Asignación y pagos dentro de transacciones con bloqueo de fila, para que nunca haya doble asignación ni doble cobro.
- Clave de idempotencia en toda operación que cambie datos desde el móvil.
- Eventos de dominio con patrón outbox para notificaciones y analítica.
- API versionada (`/v1`) y compatible hacia atrás, porque las apps instaladas desde Apklis o APK se actualizan despacio; versión mínima forzable para cambios críticos.
- Feature flags para servicios, efectivo, idiomas y ciudades.
- Multiciudad desde el diseño: zonas por provincia y municipio.

### Modelo de datos

| Entidad | Campos clave |
| --- | --- |
| usuario | rol o roles, teléfono, email, idioma, país, estado, 2FA |
| cliente | usuario, membresía, créditos, prestadores bloqueados |
| paciente | cliente, datos básicos, datos de salud cifrados, contacto de emergencia |
| familiar_observador | paciente, usuario, permisos |
| prestador | usuario, sexo, tipo (enfermería o cuidado), título y certificaciones verificados, municipios, servicios, calificación, nivel, estado, deuda de efectivo |
| documento_verificacion | prestador, tipo, estado, vencimiento, verificador |
| disponibilidad | prestador, regla semanal, excepciones |
| servicio_catalogo | código, categoría, certificación exigida, base legal, precio base, admite efectivo, flag |
| solicitud | cliente, paciente, servicio, lugar, inicio, fin, preferencia de sexo, requisitos, favorito, estado, precio, forma de pago |
| turno | solicitud, inicio, fin, prestador, estado (un plan tiene muchos turnos) |
| oferta | turno, prestador, orden, enviada, vence, respuesta, motivo |
| registro_asignacion | turno, candidatos, descartes con motivo, índices, semilla del sorteo |
| bitacora_entrada | turno, tipo, datos cifrados, creada sin conexión en, sincronizada en |
| pago | solicitud, proveedor, referencia externa, importe, moneda, estado |
| movimiento_contable | cuenta, debe o haber, importe, referencia |
| liquidacion | prestador, periodo, importe, método, comprobante |
| calificacion | turno, autor, destinatario, nota, etiquetas |
| incidencia | turno, tipo, gravedad, estado, resolución |
| mensaje | conversación, autor, texto, oculto por filtro |
| configuracion | clave, valor, versión, modificado por |
| auditoria | actor, acción, entidad, valor anterior, valor nuevo, IP, fecha |

## Seguridad y privacidad

La plataforma maneja datos de salud, direcciones de personas vulnerables y dinero. Aplica seguridad desde el diseño, con OWASP ASVS nivel 2 como referencia para web y API y OWASP MASVS para las apps móviles.

### Identidad y acceso

- Acceso con código de un solo uso por SMS o email, con límite de intentos. Contraseña opcional, guardada con Argon2id.
- Tokens de acceso de 15 min y tokens de renovación rotativos, con revocación de sesiones.
- Doble factor obligatorio (TOTP) para todo el personal del panel, con sesiones cortas.
- Roles con permisos mínimos: cliente, observador, prestador, coordinador, verificador, soporte, finanzas y administrador.
- **Acceso por relación:** un prestador ve los datos de salud de un paciente solo mientras tiene un turno asignado con él.
- Biometría en el móvil para reabrir sesión.

### Protección de datos

- TLS 1.2 o superior en todo, con HSTS.
- Cifrado en reposo de la base y cifrado por campo para datos de salud, documentos y notas, con claves en un gestor de claves y rotación periódica.
- Minimización: solo los datos necesarios. Los datos personales nunca viajan en URLs ni aparecen en logs.
- Plazos de conservación definidos por tipo de dato (por ejemplo, documentos de candidatos rechazados se borran a los 30 días). Pendientes de validación legal.
- El usuario puede exportar sus datos y borrar su cuenta, salvo los registros contables que la ley obligue a conservar.
- En el móvil: tokens en Keychain o Keystore, datos sin conexión cifrados y borrado local al cerrar sesión.

### Aplicación

- Validación de entradas en el servidor, consultas parametrizadas, protección CSRF y XSS, política de contenido estricta y cabeceras de seguridad.
- Límites de frecuencia y protección contra bots en registro, códigos, ofertas y pagos.
- Archivos: tipos y tamaños permitidos, análisis antivirus y acceso solo por URL firmada.
- Confirmaciones de pago verificadas contra la API de la pasarela y protegidas contra repetición.
- Secretos fuera del código y nunca dentro de las apps; escaneo automático de dependencias.

### Personas y confianza

- Verificación de prestadores, código de check-in, botón SOS y mínima información compartida entre las partes.
- Política contra el acoso, con protocolo de respuesta y suspensión preventiva.
- Pacientes con demencia u otra incapacidad: consentimiento de su responsable.

### Fraude

- Pagos: límites por tarjeta y por cliente, revisión de patrones anómalos y gestión de contracargos.
- Prestadores: detección de cuentas duplicadas y de servicios ficticios pactados para cobrar bonos.
- Promociones: un uso por teléfono y dispositivo.

### Operación segura

- Auditoría inmutable de acciones sensibles: ver datos de salud, cambiar configuración, reembolsar, asignar a mano.
- Copias de seguridad cifradas cada día y prueba de restauración mensual. Objetivo: pérdida máxima de 1 h de datos y recuperación en 4 h.
- Plan de respuesta a incidentes y aviso a los usuarios afectados.
- Prueba de penetración externa antes del lanzamiento público.
- Cumplir la Ley 149/2022 de Protección de Datos Personales de Cuba y, si se atiende a pagadores residentes en la Unión Europea, el RGPD. Ambos puntos, pendientes de validación legal.

## Cumplimiento legal en Cuba

La empresa confirma que tiene autorizados los cuidados básicos de enfermería y el cuidado de personas, y que hay más servicios en proceso de autorización. La plataforma, con el nombre comercial enfermera24, ofrece solo servicios cuya autorización está registrada en el panel. La tabla resume el marco normativo de referencia según la prensa; las autorizaciones concretas de la empresa prevalecen.

| Norma o hecho | Qué establece | Implicación para el producto |
| --- | --- | --- |
| [Decreto 160/2026](https://www.cubanet.org/?p=458450), Gaceta del 28 de julio de 2026 | El numeral 64 del anexo reserva al Sistema Nacional de Salud las actividades técnicas y profesionales de atención médica y social; la misma sección permite autorizar a mipymes en farmacia, óptica y servicios de "cuidado y rehabilitación" | Cada servicio del catálogo se activa solo con su autorización registrada |
| [Acuerdo 10249/2025](https://diariodecuba.com/cuba/1772230970_65651.html), Gaceta del 26 de febrero de 2026 | Permite a mipymes privadas gestionar residencias de cuidado para adultos mayores y personas con discapacidad, con aval municipal del MINSAP, curso obligatorio en escuelas de cuidadores y licencia sanitaria | Precedente de autorización en cuidado; no cubre el cuidado a domicilio. Prever campo de "certificado de escuela de cuidadores" en la verificación |
| [Advertencia de Salud Pública de Camagüey](https://www.cubanet.org/?p=458450) | Anuncia actuaciones contra quienes ofrezcan o promocionen servicios médicos privados | Los textos públicos ofrecen solo los servicios autorizados del catálogo |
| [Decreto-Ley 91/2024, Gaceta del 19 de agosto de 2024](https://diariodecuba.com/economia/1724318456_56731.html) | Califica como contravención muy grave publicitar actividades no autorizadas en redes u otros canales | Todo texto público (web, tiendas, redes) editable desde el panel y revisado por legal |

### Lo que el producto debe implementar

- Cada servicio del catálogo guarda su base legal; el panel no deja activar un servicio sin ella.
- Textos legales, nombres de servicios y descripciones editables desde el panel, sin publicar código nuevo.
- Términos y condiciones, política de privacidad, contrato del prestador y consentimiento informado del paciente, redactados por abogado y versionados en la plataforma con aceptación registrada.
- Campos para la figura legal de cada prestador (por ejemplo, trabajador por cuenta propia) y para la relación con la empresa operadora.

### Pendientes legales

- [ ] Registrar en el panel la autorización de cada servicio activo, con su vencimiento, y la de cada nuevo servicio aprobado.
- [ ] Figura legal de los prestadores y si la plataforma puede cobrar en su nombre.
- [ ] Fiscalidad de comisiones, liquidaciones y retenciones.
- [ ] Revisar con el abogado los textos públicos antes del lanzamiento.
- [ ] Normativa de sanciones de EE. UU. aplicable a pagadores residentes en EE. UU. y a la pasarela.
- [ ] Entidad y país desde los que se abren las cuentas de Apple y Google.

## Requisitos no funcionales y métricas

La plataforma debe ir rápida en una conexión cubana lenta, aguantar 1.000 turnos al día sin cambiar de arquitectura y medir desde el primer día la recompra y la equidad, que son las dos métricas del negocio.

### Requisitos no funcionales

| Requisito | Objetivo |
| --- | --- |
| Disponibilidad de la API | 99,5 % mensual en el MVP; 99,9 % desde la v1 |
| Latencia de la API (p95, en servidor) | Menos de 500 ms |
| Web app en 3G lenta | Interactiva en menos de 5 s |
| Tamaño del APK | Menos de 30 MB |
| Compatibilidad | Android 8 o superior (verificar con el SDK de Expo vigente) e iOS 15 o superior; pantallas desde 360 px |
| Accesibilidad | WCAG 2.1 AA |
| Idiomas | Español de Cuba e inglés |
| Escala inicial | 10.000 clientes, 500 prestadores y 1.000 turnos diarios |
| Trabajo sin conexión (app del prestador) | Hasta 72 h sin red sin perder datos |
| Aviso crítico | Entregado por al menos un canal en menos de 2 min en el 95 % de los casos |

### Analítica

- Eventos de producto para los embudos de solicitud, pago y asignación, en una herramienta autoalojada o accesible desde Cuba.
- Ningún dato de salud ni dato personal identificable en la analítica.
- Panel de indicadores dentro del panel de operaciones.

### Indicadores clave

| Indicador | Definición | Meta inicial propuesta |
| --- | --- | --- |
| Recompra a 60 días | Clientes que vuelven a pedir dentro de la plataforma | 40 % o más |
| Cobertura | Solicitudes asignadas entre solicitudes pagadas | 95 % o más |
| Equidad | Diferencia de horas entre prestadores elegibles con igual disponibilidad | 15 % o menos |
| Tiempo de asignación | Mediana en servicios programados | Menos de 30 min |
| Puntualidad | Check-ins a tiempo | 95 % o más |
| No presentados | Turnos sin prestador sin aviso | Menos del 2 % |
| Sustitución a tiempo | Sustituciones dentro del plazo garantizado | 90 % o más |
| Calificación media | Nota de clientes a prestadores | 4,6 o más |
| Pago con tarjeta | Ingresos cobrados con tarjeta | Creciente mes a mes |
| Fuga estimada | Pares cliente-prestador que dejan de reservar tras 2 o más servicios | Decreciente mes a mes |

## Plan de entrega por fases

Cuatro fases, cada una cerrada por criterios de aceptación verificables; no se empieza una fase sin cumplir los de la anterior. Las duraciones son estimaciones de planificación.

### Fase 0: bases (1 a 2 semanas)

Arranca la revisión legal, se abren cuentas (pasarela, tiendas, dominio), se prueba desde Cuba cada proveedor, se diseñan los prototipos y se monta el monorepo con CI/CD y entornos.

- [ ] `docs/DECISIONES.md` con stack, proveedores y supuestos.
- [ ] Prototipo navegable de los flujos de cliente y prestador aprobado.
- [ ] Informe de pruebas de acceso desde una conexión cubana para cada dependencia.

### Fase 1: MVP en piloto (6 a 8 semanas)

Web app de cliente (PWA), app Android del prestador y panel de operaciones. Servicios de un día (cuidados básicos de enfermería y cuidado), motor de asignación completo, pago con tarjeta y efectivo con reglas, check-in y check-out, bitácora básica, chat con filtro, SMS, calificaciones, incidencias, libro contable y liquidación asistida. Piloto en La Habana con 20 a 30 prestadores.

- [ ] Un cliente nuevo pide y paga en menos de 3 min con una conexión 3G simulada.
- [ ] El motor supera la simulación de equidad (1.000 solicitudes, 50 prestadores, diferencia de 15 % o menos).
- [ ] Cero dobles asignaciones en una prueba de concurrencia con 100 ofertas simultáneas.
- [ ] Un pago solo se marca como cobrado tras la confirmación del servidor.
- [ ] La bitácora funciona 24 h sin conexión y sincroniza sin duplicados.
- [ ] Prueba de seguridad sin hallazgos críticos ni altos abiertos.

### Fase 2: lanzamiento público (4 a 6 semanas)

App de cliente en Android e iOS, sitio web público optimizado para buscadores, planes de 7, 15 y 30 días, membresía, favoritos, sustitución garantizada, familiares observadores, inglés, publicación en Apklis, Google Play y App Store, liquidaciones automáticas, informe de equidad y detección de fuga.

- [ ] Apps aprobadas y publicadas en las tres tiendas, más APK descargable desde la web.
- [ ] Un plan de 15 días se asigna, se sustituye un turno y se liquida sin intervención manual.
- [ ] Indicadores clave visibles en el panel con datos reales del piloto.

### Fase 3: escala

Nuevas ciudades, nuevos servicios cuando estén autorizados, llamadas dentro de la app, niveles de prestador, tarifa de liberación, pasarelas adicionales y analítica avanzada.

### Definición de terminado para cualquier función

Pruebas automáticas (unitarias y de integración; extremo a extremo en flujos de pago y asignación), textos en ambos idiomas, accesibilidad revisada, revisión de seguridad, eventos de analítica, documentación actualizada y probado en un Android de gama baja con red lenta.

## Riesgos, decisiones pendientes y entregables

Los tres riesgos que pueden hundir el proyecto son el marco legal, la fuga de clientes y la falta de prestadores al arrancar; el resto se mitiga con buena ingeniería.

### Riesgos

| Riesgo | Impacto | Mitigación |
| --- | --- | --- |
| Cambios normativos o autorizaciones que vencen | Alto | Autorización de cada servicio registrada con vencimiento y aviso previo; servicios que se desactivan desde el panel sin tocar código |
| Desintermediación tras el primer servicio | Alto | Las cuatro capas de retención; medir fuga desde el piloto |
| Pocos prestadores al arrancar | Alto | Reclutar antes del lanzamiento; garantía de horas mínimas a los primeros prestadores durante el piloto |
| Incidente grave con un paciente | Alto | Verificación, SOS, protocolos escritos, seguro si es viable |
| La pasarela rechaza tarjetas o se interrumpe | Alto | Adaptador de pagos, segunda pasarela preparada, efectivo controlado |
| Cuentas de desarrollador o tiendas no disponibles | Medio | Apklis, APK directo y PWA; cuentas a nombre de una entidad en un país habilitado |
| Servicios en la nube bloqueados desde Cuba | Medio | Pruebas en la fase 0 y proveedores alternativos |
| Fraude en pagos en efectivo | Medio | Deuda de comisión, límites, confirmación del cliente |
| Apagones y mala conectividad | Medio | Diseño sin conexión y avisos redundantes por SMS |

### Decisiones pendientes del cliente

- [ ] Comisión, tarifas por servicio y descuentos de planes.
- [ ] Regla definitiva de efectivo.
- [ ] Método de liquidación a prestadores.
- [ ] Ciudad piloto.
- [ ] Modo de equidad: igualdad de horas o proporcional a la disponibilidad.
- [ ] Plazo de sustitución garantizada.
- [ ] Precio de la membresía y de la tarifa de liberación.

### Entregables que debes producir

1. Antes de programar: resumen, supuestos, riesgos y plan detallado de la fase 1.
2. `docs/ARQUITECTURA.md` con diagramas de contexto y contenedores.
3. Esquema de base de datos con migraciones y datos de prueba realistas de Cuba.
4. Especificación OpenAPI de la API.
5. Código del monorepo, fase por fase.
6. Pruebas automáticas, incluida la simulación de equidad del motor de asignación.
7. `docs/SEGURIDAD.md` con modelo de amenazas.
8. `docs/OPERACIONES.md` con procedimientos: sustitución, incidencia, SOS, conciliación y liquidación.
9. Guía de despliegue y de publicación en Apklis, Google Play y App Store.
10. `docs/DECISIONES.md` siempre actualizado.

## Fuentes

- [Decreto 160/2026 y advertencia de Salud Pública de Camagüey](https://www.cubanet.org/?p=458450), CubaNet.
- [Acuerdo 10249/2025 sobre residencias de cuidado gestionadas por mipymes](https://diariodecuba.com/cuba/1772230970_65651.html), Diario de Cuba.
- [Decreto-Ley 91/2024 de contravenciones](https://diariodecuba.com/economia/1724318456_56731.html), Diario de Cuba.
- [TropiPay Gateway for WooCommerce](https://wordpress.org/plugins/tropipay-gateway-for-woocommerce/), documentación de integración con la API de TropiPay.
