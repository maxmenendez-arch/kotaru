# Despliegue de enfermera24

El piloto corre en el VPS de vigía (Hostinger, VM `2241473`, `179.67.231.155`) como proyecto Docker `enfermera24`. Arquitectura y motivos: `docs/ARQUITECTURA.md` y decisiones D-02, D-03 y D-06.

## Piezas

| Pieza | Dónde | Notas |
| --- | --- | --- |
| Compose | `deploy/docker-compose.yml` | Plantilla sin secretos; es el contenido exacto del proyecto en Hostinger |
| Entorno | Proyecto `enfermera24` en Hostinger (campo `environment`) | Único lugar con los secretos |
| Paquete | Rama `enfermera24-paquetes` de kotaru (`paquete.bin`, `version.txt`) | Cifrado y autenticado con AES-256-GCM |
| Caddy propio | `deploy/Caddyfile`, dentro del paquete | Rutas, cabeceras, contraseña de la vista previa |
| Caddy de vigía | Proyecto `vigia-demo` | Solo reenvía `enfermera24.com`, `www` y `panel` a `enfermera24-web:80`. No se vuelve a tocar |
| DNS | Zona `enfermera24.com` en Hostinger | `@` y `panel` → A `179.67.231.155`; `www` → CNAME a la raíz |

## Variables del entorno (nombres; los valores solo en Hostinger)

`E24_DOMINIO`, `E24_CANAL_URL`, `E24_PAQUETE_CLAVE`, `E24_DB_CLAVE`, `E24_REDIS_CLAVE`, `E24_CLAVE_DATOS`, `E24_SECRETO_JWT`, `E24_VISTA_USUARIO`, `E24_VISTA_HASH_B64` (hash bcrypt de la contraseña de la vista previa, en base64).

Pendientes de que Max las consiga: claves de TropiPay (sandbox y luego producción) y proveedor de SMS.

## Desplegar una versión (lo hace cada pasada nocturna)

1. Commit y push de la rama `enfermera24` con todo en verde.
2. Lee la clave del paquete: operación `vps_docker_get` (VM `2241473`, proyecto `enfermera24`), campo `environment`, variable `E24_PAQUETE_CLAVE`. Guárdala solo en `~/.e24-clave` (`chmod 600`), fuera del repositorio, y no la imprimas.
3. Empaqueta y publica:
   ```sh
   E24_PAQUETE_CLAVE="$(cat ~/.e24-clave)" node scripts/empaquetar.mjs
   sh scripts/publicar-paquete.sh
   ```
4. Espera 5 minutos (GitHub guarda en caché `raw.githubusercontent.com`).
5. Reinicia el proyecto: `vps_docker_restart` (VM `2241473`, proyecto `enfermera24`). El contenedor `api` descarga, verifica, instala y migra; el `worker` y Caddy se actualizan solos.
6. Comprueba con `vps_docker_containers` que `api` está `healthy` (hasta 10 minutos) y con WebFetch que `https://enfermera24.com/api/v1/salud` devuelve la versión nueva y `estado: ok`.
7. Añade la línea a `docs/nocturno/despliegues.md`.

Si GitHub sirvió una copia vieja, el contenedor sigue con la versión anterior y lo dice en su registro: espera 5 minutos más y reinicia otra vez.

## Volver a una versión anterior

En `docs/nocturno/despliegues.md` está el commit de cada versión que quedó sana. `git checkout <commit>`, empaqueta, publica, espera y reinicia. Vuelve después a la punta de la rama.

## Cambiar el compose (raro)

Solo si un trabajo necesita un servicio o una variable nueva:

1. `vps_docker_get` → guarda el `environment` actual (no lo imprimas).
2. `vps_docker_create` con `project_name: enfermera24`, `content` = `deploy/docker-compose.yml` del commit y `environment` = el actual más las variables nuevas (secretos nuevos con `openssl rand -hex 32`). Nunca quites ni cambies una variable existente: la base de datos depende de `E24_DB_CLAVE`.
3. Comprueba los contenedores como en el paso 6.

## Abrir el sitio al público (solo cuando Max lo pida)

Quitar `import vista_privada` y la cabecera `X-Robots-Tag` del `deploy/Caddyfile`, ajustar `robots.txt`, y desplegar. Antes: textos revisados por el abogado (Decreto-Ley 91/2024).
