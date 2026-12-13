# Despliegue de enfermera24

El piloto corre en el VPS de vigía (Hostinger, VM `2241473`, `179.67.231.155`) como proyecto Docker `enfermera24`. Arquitectura y motivos: `docs/ARQUITECTURA.md` y decisiones D-02, D-03 y D-06.

## Piezas

| Pieza          | Dónde                                                                  | Notas                                                                                        |
| -------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Compose        | `deploy/docker-compose.yml`                                            | Plantilla sin secretos; es el contenido exacto del proyecto en Hostinger                     |
| Secretos       | Volumen `secretos` del proyecto (y `caddy_datos` para la vista previa) | Los genera el VPS la primera vez; nunca salen de allí (D-13)                                 |
| Paquete        | Rama `enfermera24-paquetes` de kotaru (`paquete.tgz`, `version.txt`)   | `version.txt` = versión y sha256; el contenedor lo comprueba                                 |
| Caddy propio   | `deploy/Caddyfile`, dentro del paquete                                 | Rutas, cabeceras, contraseña de la vista previa                                              |
| Caddy de vigía | Proyecto `vigia-demo`                                                  | Solo reenvía `enfermera24.com`, `www` y `panel` a `enfermera24-web:80`. No se vuelve a tocar |
| DNS            | Zona `enfermera24.com` en Hostinger                                    | `@` y `panel` → A `179.67.231.155`; `www` → CNAME a la raíz                                  |

## Secretos y contraseña de la vista previa

Nadie fuera del VPS conoce los secretos (D-13). El servicio `secretos` crea, si faltan, `db_clave`, `redis_clave`, `clave_datos`, `secreto_jwt` y `app.env` en el volumen `secretos`; `api` y `worker` cargan `app.env` al arrancar.

La contraseña de la vista previa (usuario `vista`) la genera el contenedor `web` la primera vez y la escribe una sola vez en su registro: hPanel → VPS → Docker Manager → `enfermera24` → contenedor `web` → registros. Para fijar una concreta, pon `E24_VISTA_CONTRASENA=<la que quieras>` en las variables de entorno del proyecto `enfermera24` en hPanel (nunca en el repo) y vuelve a desplegar el proyecto; el contenedor `web` la guarda en `/data/vista.txt`. Si quitas la variable se mantiene la última. Para volver a una aleatoria, quita la variable, borra `/data/vista.txt` del volumen `caddy_datos` y reinicia (sale una nueva en el registro).

Pendiente de que Max lo consiga: proveedor de SMS.

## Primera cuenta de administrador (D-96)

Mientras no hay ninguna cuenta con el rol `administrador`, la API escribe al arrancar un código de un solo uso en su registro. Para canjearlo:

1. hPanel → VPS → Docker Manager → `enfermera24` → contenedor `api` → registros: busca la línea «ALTA DE ADMINISTRADOR» y copia el código (16 letras y cifras en grupos de 4). Vale 24 horas y admite 5 intentos fallidos; si caducó o se bloqueó, reinicia el proyecto y sale uno nuevo (cada arranque anula el anterior).
2. Entra en `panel.enfermera24.com` con tu cuenta. En la vista previa no salen SMS: usa un email de `demo.enfermera24.com` (el código de entrada sale en pantalla, D-32), mejor uno difícil de adivinar, porque cualquiera con la contraseña de la vista previa puede pedir el código de esa dirección.
3. Saldrá «Esta cuenta no es del personal». Pulsa «Tengo un código de alta de administrador», escribe el código y «Hacer administradora esta cuenta».
4. Configura el doble factor en el acto (clave o enlace en tu aplicación de códigos y el primer código) y guarda los códigos de recuperación. Hasta entonces la cuenta no puede usar el panel; una vez configurado, nadie más puede cambiarlo.

Queda auditado como `alta_administrador_inicial`. En cuanto hay un administrador no se genera ningún código más.

## Credenciales de TropiPay (F1-18, D-31)

El adaptador está hecho y probado con respuestas grabadas; mientras no haya claves, la API sigue con la pasarela simulada.

**Qué hace falta (solo Max puede darlo):**

1. Acceso a la sandbox de TropiPay (`https://sandbox.tropipay.me`, sin dinero real). Según su guía (doc.tropipay.com → Basics → Setting up credentials): abrir una cuenta real de TropiPay, completar la verificación de identidad (KYC) y pedir a su soporte las credenciales de sandbox; no hay cuentas de prueba compartidas. Más adelante, la cuenta de empresa de LEHA para producción.
2. En la sandbox, menú «Applications and credentials»: crear una credencial de API con los permisos mínimos para crear enlaces de pago y recibir pagos, más leer movimientos. **Dejar vacío el campo de IP** (si no, TropiPay responde «Forbidden»). Da un **client_id** y un **client_secret**.

**Cómo dárselas sin que pasen por el chat ni por el repo:** en hPanel → VPS → Docker Manager → proyecto `enfermera24` → variables de entorno, añade:

| Variable                     | Valor                                      |
| ---------------------------- | ------------------------------------------ |
| `E24_PAGOS_PROVEEDOR`        | `tropipay`                                 |
| `E24_TROPIPAY_ENTORNO`       | `sandbox` (producción solo cuando se abra) |
| `E24_TROPIPAY_CLIENT_ID`     | el client_id de la sandbox                 |
| `E24_TROPIPAY_CLIENT_SECRET` | el client_secret de la sandbox             |

Después basta con decir «ya están las claves de TropiPay» (sin pegarlas). La siguiente pasada:

1. Añade las cuatro variables al ancla `x-app` del compose (`${VAR:-}`; hay que recortar comentarios para seguir por debajo de 8.192 caracteres) y recrea el proyecto como dice «Cambiar el compose».
2. Hace un pago de prueba en la sandbox con las tarjetas de prueba de TropiPay (`4111 1111 1111 1111`, aceptada; `4000 0000 0000 0002`, rechazada), graba las respuestas reales (sin claves) en `services/api/test/grabaciones/tropipay.json` y comprueba lo que D-31 deja pendiente: si el importe de los movimientos es bruto o neto, si el filtro por referencia funciona y si el token necesita `scope`.
3. Si algo falla, vuelve a `E24_PAGOS_PROVEEDOR=simulado` (la pasarela simulada sigue disponible fuera de producción).

TropiPay de producción (dinero real) solo arranca con `E24_ENTORNO=produccion`; la API se niega a usarlo en el piloto.

### Prueba de cobro real (D-113)

Para comprobar la conexión con dinero de verdad antes de abrir el servicio, la vista previa admite una **prueba de cobro real** solo para la administración: en el panel, pestaña «Sistema», «Prueba de cobro real con TropiPay» crea un enlace de pago de 1 a 5 USD (como mucho 3 al día), al margen de las solicitudes y del libro contable. Los pagos del sitio siguen simulados. Se enciende con estas variables del proyecto en hPanel (el compose ya las pasa a `api` y `worker`):

| Variable                     | Valor                          |
| ---------------------------- | ------------------------------ |
| `E24_TROPIPAY_PRUEBA_REAL`   | `si`                           |
| `E24_TROPIPAY_ENTORNO`       | `produccion` (o `sandbox`)     |
| `E24_TROPIPAY_CLIENT_ID`     | el client_id de esa cuenta     |
| `E24_TROPIPAY_CLIENT_SECRET` | el client_secret de esa cuenta |

Cambiar variables exige volver a crear el proyecto (`vps_docker_create` con el compose fijado al commit y el entorno completo, incluida `E24_VISTA_CONTRASENA`). Para apagarla: `E24_TROPIPAY_PRUEBA_REAL` vacía o `no`. La API rechaza la prueba en producción y si `E24_PAGOS_PROVEEDOR` no es `simulado`. TropiPay avisa en `/api/v1/pagos/prueba-real/notificacion` (fuera de la contraseña de la vista previa, como toda `/api/`); el resultado y lo que confirma TropiPay (importe, comisión, neto, si los da) se ven en el panel y en la tabla `prueba_pago_real`. `E24_PAGOS_PROVEEDOR` no está en el compose: se añadirá cuando se abra el servicio.

## Desplegar una versión (lo hace cada pasada nocturna)

1. Commit y push de la rama `enfermera24` con todo en verde.
2. Empaqueta y publica (no hace falta ningún secreto):
   ```sh
   node scripts/empaquetar.mjs
   sh scripts/publicar-paquete.sh
   ```
3. Espera 5 minutos (GitHub guarda en caché `raw.githubusercontent.com`).
4. Reinicia el proyecto: `vps_docker_restart` (VM `2241473`, proyecto `enfermera24`). El contenedor `api` descarga, verifica, instala y migra; el `worker` y Caddy se actualizan solos.
5. Comprueba con `vps_docker_containers` que `api` está `healthy` (hasta 10 minutos) y con WebFetch que `https://enfermera24.com/api/v1/salud` devuelve la versión nueva y `estado: ok`.
6. Añade la línea a `docs/nocturno/despliegues.md`.

Si GitHub sirvió una copia vieja, el sha256 no coincide, el contenedor sigue con la versión anterior y lo dice en su registro: espera 5 minutos más y reinicia otra vez.

## Registro de la API y el worker (F1-41, D-82)

Cada línea del registro de los contenedores `api` y `worker` es un JSON: `{"t":"…","nivel":"info|aviso|error|alerta","origen":"API|worker|http|…","msg":"…", …}`. Las líneas de comprobación del despliegue siguen en `msg` con el mismo texto («instalada la version …» la escribe el instalador del compose en texto plano, como antes; «migraciones: …», «API <versión> (piloto) escuchando en :3000», «worker <versión> en marcha»), así que basta con buscar ese texto. Las alertas llevan `"nivel":"alerta"` y su `msg` empieza por «ALERTA». Nunca hay datos personales: los campos con nombre de dato personal salen como «[oculto]» y los teléfonos, emails y tokens, enmascarados.

## Estado del sistema en el panel (F1-41, D-83)

La pestaña «Sistema» del panel (coordinación, soporte y administración) muestra la versión, si responden Postgres y Redis, el último latido y la última vuelta de cada tarea del worker, la última copia de seguridad, los avisos sin entregar y las peticiones de la última hora por clase y por ruta (p50 y p95), con alertas arriba (críticas: base de datos o Redis caídos, worker sin latido más de 3 minutos, ninguna copia buena en 26 horas, última copia sin restaurar bien; avisos: avisos fallidos o atascados, tareas fallidas, errores 5xx). Lo mismo en JSON en `GET /api/v1/panel/sistema`. Las métricas viven en la memoria de la API: tras cada despliegue empiezan de cero.

También muestra la cola del worker (BullMQ: en espera, en curso, programadas y fallidas guardadas); más de 50 en espera es la alerta «cola atascada» (D-84). Cada minuto el worker avisa por push a cada persona de coordinación activa, en su idioma, de las alertas que debe conocer (copia vencida o fallida, avisos fallidos o atascados, tareas fallidas, cola atascada), una vez al día por alerta. El registro de Docker de `api` y `worker` aún no rota por tamaño: el compose está a 20 caracteres del límite de Hostinger y se hará en el próximo cambio del compose (D-84).

## Copias de seguridad (F1-40, D-81)

- **Cuándo y dónde:** el worker hace una copia cada día a las 3:30 de La Habana (y a los 2 minutos de arrancar si no hay ninguna buena de las últimas 26 horas) en `/opt/e24/copias/e24-AAAA-MM-DD.copia` (volumen `codigo`, carpeta `0700`, archivos `0600`). Se guardan las de los últimos 7 días y la del domingo de las últimas 5 semanas. Por decisión de Max (12/12/2026) las copias se quedan en el VPS por ahora; el envío fuera del VPS se activa cuando elija destino (almacenamiento compatible con S3 u otro servidor).
- **Qué llevan:** la lista de migraciones aplicadas y los datos de todas las tablas, leídos en una sola instantánea, comprimidos y cifrados con la clave de datos (`clave_datos` del volumen `secretos`, AES-256-GCM). Sin esa clave la copia no se puede leer: cuando las copias salgan del VPS, Max tendrá que guardar una copia de la clave en otro sitio seguro (nunca en el repositorio).
- **Prueba automática:** cada copia se restaura en una base desechable (`e24_restauracion`, en el mismo Postgres) y se compara tabla por tabla (filas y huella SHA-256 del contenido); después se borra esa base. El resultado queda en la tabla `copia_seguridad` y en el registro del worker: «copia e24-… restauración ok» o una línea «ALERTA copia …».
- **Restaurar tras un desastre** (necesita acceso al VPS por SSH, lo hace Max o quien él diga): `docker exec -it enfermera24-worker-1 node /opt/e24/actual/api/copias.js lista` para ver las copias; `… copias.js probar e24-AAAA-MM-DD.copia` para comprobar una; `… copias.js restaurar e24-AAAA-MM-DD.copia e24_restaurada` para cargarla en una base NUEVA (nunca encima de la que está en uso). Para pasar la aplicación a la base restaurada: parar `api` y `worker`, renombrar las bases con `psql` (`ALTER DATABASE e24 RENAME TO e24_vieja; ALTER DATABASE e24_restaurada RENAME TO e24;`) y arrancar de nuevo. Si el VPS se perdió entero, hace falta además la clave de datos guardada aparte.

## Volver a una versión anterior

En `docs/nocturno/despliegues.md` está el commit de cada versión que quedó sana. `git checkout <commit>`, empaqueta, publica, espera y reinicia. Vuelve después a la punta de la rama.

## Cambiar el compose (raro)

Solo si un trabajo necesita un servicio nuevo o un cambio de arranque:

1. Edita `deploy/docker-compose.yml`, valida con `docker compose -f deploy/docker-compose.yml config -q` y comprueba que sigue por debajo de 8.192 caracteres (límite de Hostinger). Si no cabe, mueve lógica al paquete (`deploy/`), nunca `descargar`. Ningún contenedor de larga vida corre como root (D-74): `api` y `worker` como `node` (1000), `web` como 1001, `redis` como `redis` (999); el servicio de una vez `permisos` pasa los volúmenes a esos dueños. Un servicio nuevo que escriba en un volumen necesita su `chown` ahí.
2. Commit y push, y `vps_docker_create` con `project_name: enfermera24` y `content` = la URL cruda del archivo fijada al commit (`https://raw.githubusercontent.com/maxmenendez-arch/kotaru/<sha completo>/deploy/docker-compose.yml`): así no hay que escapar el YAML y es exactamente el del repo. Los volúmenes (base de datos, secretos) se conservan.
3. Comprueba los contenedores como en el paso 5.

## Abrir el sitio al público (solo cuando Max lo pida)

Quitar `import vista_privada` y la cabecera `X-Robots-Tag` del `deploy/Caddyfile`, ajustar `robots.txt`, y desplegar. Antes: textos revisados por el abogado (Decreto-Ley 91/2024).
