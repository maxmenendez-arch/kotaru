# Seguridad de enfermera24: modelo de amenazas y controles

Primera versión (F1-38, D-71 y D-72). Referencias: OWASP ASVS nivel 2 para la web y la API y OWASP MASVS para las apps (especificación, «Seguridad y privacidad»). Este documento se mantiene vivo: cada control nuevo o cada hueco encontrado se anota aquí. Lo legal que no está confirmado se marca «pendiente de validación legal».

## Qué protegemos

| Activo                                                                               | Por qué importa                                                                    |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Datos de salud de los pacientes (condiciones, medicación, bitácora del turno, fotos) | Datos sensibles de personas vulnerables; su filtración daña a la persona y a LEHA. |
| Direcciones y horarios de pacientes                                                  | Dicen dónde vive una persona mayor y cuándo está sola.                             |
| Identidad y documentos de los prestadores                                            | Carnés, títulos y antecedentes: robo de identidad.                                 |
| Dinero: pagos, propinas, saldos, liquidaciones, efectivo                             | Fraude y pérdidas directas.                                                        |
| Cuentas y sesiones (clientes, prestadores y personal del panel)                      | La puerta a todo lo anterior.                                                      |
| Configuración y auditoría                                                            | Cambiar precios, comisiones o borrar rastros.                                      |

## Actores

- **Cliente o familiar** (a menudo desde el extranjero), **observador**, **prestador**, **personal del panel** (coordinador, verificador, soporte, finanzas, administrador).
- **Atacante externo** sin cuenta: bots, relleno de credenciales, fuerza bruta de códigos, inundación.
- **Usuario legítimo malicioso**: un cliente que intenta ver otra solicitud, un prestador que intenta ver pacientes sin turno, servicios ficticios para cobrar bonos.
- **Pasarela de pago** (TropiPay) y **proveedores de mensajería**: confiables, pero sus avisos se verifican.
- **Infraestructura compartida**: el VPS lo comparte vigía; el Caddy de vigía es el borde.

## Amenazas y controles por flujo

Estado: **hecho** (en el código, con pruebas), **parcial** o **pendiente**.

### 1. Alta y entrada (código de un solo uso, contraseña, doble factor)

| Amenaza                                               | Control                                                                                                                           | Estado                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Fuerza bruta del código de 6 cifras                   | 5 intentos por código y se anula; el código caduca a los 10 min; comparación en tiempo constante                                  | hecho (`IdentidadServicio`) |
| Bombardeo de SMS o email a un tercero (coste y acoso) | 3 códigos por destino cada 15 min, serializados con candado                                                                       | hecho                       |
| Bots que piden códigos a muchos destinos desde una IP | Límite por IP del grupo `codigo` (60 cada 15 min, amplio por el CGNAT de ETECSA)                                                  | hecho (D-71)                |
| Relleno de credenciales con contraseña                | Bloqueo por intentos en la cuenta; Argon2id con parámetros OWASP; mínimo 12 caracteres (D-73); límite por IP del grupo `acceso`   | hecho                       |
| Enumeración de cuentas                                | La misma respuesta exista o no la cuenta                                                                                          | hecho                       |
| Robo de sesión                                        | Acceso de 15 min, renovación rotativa con detección de reutilización y revocación por familia                                     | hecho                       |
| Personal del panel sin segundo factor                 | TOTP obligatorio para los roles del personal                                                                                      | hecho                       |
| Captcha o prueba contra bots en el alta               | Sin decidir: Cuba tiene conexiones lentas y muchos servicios de captcha están bloqueados. Por ahora, límites por IP y por destino | pendiente                   |

### 2. Pacientes y datos de salud

| Amenaza                                  | Control                                                                                    | Estado |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| Un prestador ve pacientes que no atiende | Acceso por relación: solo mientras tiene un turno asignado                                 | hecho  |
| Un cliente ve personas cuidadas de otro  | Cada consulta filtra por el titular o el observador invitado                               | hecho  |
| Filtración de la base                    | Cifrado por campo (AES-256-GCM) de salud, notas y documentos, con rotación de claves       | hecho  |
| Consultas del personal sin rastro        | Auditoría inmutable de ver datos de salud, reembolsos, asignaciones a mano y configuración | hecho  |

### 3. Solicitudes, ofertas y asignación

| Amenaza                                               | Control                                                                              | Estado                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------- |
| Un prestador acepta ofertas en ráfaga o con un script | Grupo `ofertas`: 30 por minuto por usuario, 300 por IP                               | hecho (D-71)               |
| Aceptar la oferta de otro                             | La oferta se comprueba contra el prestador de la sesión, con bloqueo de fila         | hecho                      |
| Solicitudes falsas en masa                            | Grupo `registro`: 20 por hora por usuario, 120 por IP                                | hecho (D-71)               |
| Servicios ficticios pactados para cobrar bonos        | Detección de patrones (mismo dispositivo, mismos pares, check-in sin desplazamiento) | pendiente (F1-39 o fase 2) |

### 4. Pagos, propinas, efectivo y liquidaciones

| Amenaza                                                               | Control                                                                        | Estado       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------ |
| Confirmación de pago falsificada                                      | El aviso de la pasarela se verifica contra su API antes de dar nada por pagado | hecho        |
| Repetición del mismo aviso                                            | Idempotencia por id externo                                                    | hecho        |
| Pruebas de tarjetas robadas (carding)                                 | Grupo `pagos`: 10 cada 10 min por usuario, 120 por IP                          | hecho (D-71) |
| Inundación del endpoint de avisos                                     | Grupo `notificacion_pago`: 300 por minuto por IP                               | hecho (D-71) |
| Límites por tarjeta y por cliente, revisión de patrones, contracargos | Depende de lo que exponga TropiPay                                             | pendiente    |
| Manipular importes                                                    | El precio se calcula siempre en el servidor (`@e24/precios`)                   | hecho        |

### 5. Documentos y archivos

| Amenaza                       | Control                                                                        | Estado                       |
| ----------------------------- | ------------------------------------------------------------------------------ | ---------------------------- |
| Archivos maliciosos o enormes | Tipos permitidos (JPEG, PNG, WebP, PDF) por contenido, 5 MB, cifrados en disco | hecho                        |
| Enlaces adivinables           | Acceso solo por URL firmada y con caducidad                                    | hecho                        |
| Análisis antivirus            | ClamAV pesa más de 1 GB de RAM; el VPS tiene 4 GB compartidos                  | pendiente (decidir en F1-39) |

### 6. Panel y configuración

| Amenaza                             | Control                                                                                             | Estado |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| Escalada de privilegios             | Acceso cerrado por defecto: cada endpoint declara quién lo usa; un endpoint sin declarar se rechaza | hecho  |
| Cambios de configuración sin rastro | Auditoría con valor anterior y nuevo                                                                | hecho  |

### 7. Aplicación web y API en general

| Amenaza                                 | Control                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Estado                                                    |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Inyección SQL                           | Solo consultas parametrizadas (`pg` con `$1…`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | hecho                                                     |
| Entradas mal formadas                   | Validación con zod en el servidor: los 53 endpoints con cuerpo lo validan (en el controlador o en el servicio; la notificación de pago, con la firma de la pasarela) y los parámetros de consulta con `validar`; tubería global `TuberiaIdentificadores` para los `:id` y los `…Id` (UUID o entero positivo, si no 400 sin repetir el valor) y filtro global `FiltroErroresDeEntrada` (un valor que Postgres no puede convertir, 22P02, 22003, 22007 o 22008, da 400 sin el mensaje de Postgres; lo demás sigue como 500 genérico) | hecho (D-72), con `test/entradas.test.ts`                 |
| XSS, clickjacking                       | CSP estricta, `frame-ancestors 'none'`, React escapa por defecto                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | hecho (Caddyfile)                                         |
| Caché y rastreo de respuestas de la API | Todas las respuestas de la API, también las de error, llevan `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` y `X-Frame-Options: DENY` (gancho `onSend`; las que ya puso la ruta se respetan); HSTS y el resto los pone Caddy                                                                                                                                                                                                                                                         | hecho (D-72)                                              |
| CSRF                                    | La API usa token Bearer, no cookies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | hecho por diseño                                          |
| Datos personales en URLs                | Ninguna ruta lleva teléfono, email, nombre ni dirección; la búsqueda del cliente en el panel va por `POST /panel/clientes/buscar` con el destino en el cuerpo                                                                                                                                                                                                                                                                                                                                                                      | hecho (D-71): revisado `@Query` y `@Param` de toda la API |
| Datos personales en logs                | El notificador enmascara el destino; los logs del worker y de pagos solo llevan cuentas e identificadores; Caddy no tiene `log` (sin registro de acceso); la API no registra peticiones y los 500 responden un mensaje genérico                                                                                                                                                                                                                                                                                                    | hecho (D-72)                                              |
| Cuerpos enormes                         | 1 MB para JSON, 5 MB para archivos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | hecho                                                     |
| Dependencias con fallos conocidos       | `pnpm audit --audit-level high` en CI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | hecho (D-71)                                              |

### 8. Apps móviles (MASVS)

| Amenaza                 | Control                                                                                              | Estado                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Robo del teléfono       | Tokens en Keystore; datos sin conexión con SQLCipher; borrado al cerrar sesión; `allowBackup: false` | hecho                              |
| Secretos dentro del APK | Ninguno: todo secreto vive en el VPS                                                                 | hecho                              |
| APK alterado            | Firma de release; Apklis                                                                             | pendiente (compilar el APK, F1-37) |

## Límites de frecuencia (D-71)

Implementados en `services/api/src/comun/limites.ts` con el decorador `@LimiteFrecuencia(grupo)` y la guardia `GuardiaLimites`, que va después de la de acceso. Ventana fija en memoria (un solo contenedor de API). Cuenta por IP real (Caddy pasa `X-Forwarded-For` y la API confía solo en las redes privadas) y, con sesión, también por usuario. Pasado el límite responde `429` con `Retry-After` y `{ "error": "demasiadas_peticiones", "reintentarEnSegundos": n }`; la respuesta y la clave del contador no llevan datos personales.

| Grupo               | Endpoints                                                                                                   | Por IP       | Por usuario                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------ |
| `codigo`            | `POST /auth/codigo`                                                                                         | 60 / 15 min  | — (3 por destino en la base)         |
| `acceso`            | `POST /auth/verificar`, `/auth/entrar`, `/auth/2fa`, `/auth/renovar`, `/yo/contrasena`, `/yo/2fa/confirmar` | 120 / 15 min | — (intentos por código y por cuenta) |
| `registro`          | `POST /solicitudes`, `/prestadores/solicitud`, `/prestadores/yo/documentos`                                 | 120 / h      | 20 / h                               |
| `ofertas`           | `POST /ofertas/:id/aceptar`, `/ofertas/plan/:id/aceptar`, `/ofertas/:id/rechazar`                           | 300 / min    | 30 / min                             |
| `pagos`             | `POST /solicitudes/:id/pago`, `/turnos/:id/propina`                                                         | 120 / 10 min | 10 / 10 min                          |
| `notificacion_pago` | `POST /pagos/notificacion/:proveedor`, `/pagos/simulado/…`                                                  | 300 / min    | —                                    |

En las pruebas los límites están apagados (todas salen de la misma IP) salvo en `test/limites.test.ts`, que los activa con valores bajos.

## Pendiente (F1-39 y antes del lanzamiento público)

La revisión estilo ASVS nivel 2 y sus hallazgos están en `docs/ASVS.md` (F1-39, D-73).

Lo que quedaba de F1-38 (validación de todos los endpoints, logs y cabeceras de la API) se hizo en D-72.

1. Prueba de penetración externa antes del lanzamiento público y plan de respuesta a incidentes con aviso a los afectados (pendiente de validación legal: plazos y a quién avisar).
