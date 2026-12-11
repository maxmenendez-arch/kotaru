# Arquitectura de enfermera24

Monolito modular en TypeScript sobre PostgreSQL, con Redis y un worker para lo asíncrono. Las apps no deciden nada: asignación, pagos y permisos se resuelven en la API.

## Contexto

```mermaid
flowchart LR
  pagador([Cliente pagador<br/>Cuba o exterior]) --> e24[enfermera24]
  observador([Familiar observador]) --> e24
  prestador([Enfermera, enfermero<br/>o cuidador]) --> e24
  ops([Coordinación, verificación,<br/>soporte, administración]) --> e24
  e24 --> tropipay[(TropiPay)]
  e24 --> sms[(SMS / push / email)]
  e24 --> osm[(Teselas OpenStreetMap<br/>en caché)]
```

## Contenedores (piloto en el VPS de vigía)

```mermaid
flowchart TB
  internet((Internet)) -->|443| cv[Caddy de vigía<br/>TLS de enfermera24.com,<br/>www y panel]
  cv -->|red vigia-demo_default| web[web · caddy:2<br/>sitio, web app y panel estáticos<br/>contraseña de vista previa]
  web -->|/api/*| api[api · node:22-slim<br/>NestJS + Fastify]
  api --> db[(db · PostGIS 16)]
  api --> redis[(redis 7)]
  worker[worker · node:22-slim<br/>BullMQ] --> redis
  worker --> db
  api -. descarga y verifica .-> canal[(kotaru · rama<br/>enfermera24-paquetes)]
  subgraph interna [red interna sin salida]
    db
    redis
  end
```

- **Red interna** (`internal: true`): base de datos y Redis no tienen salida a internet ni se ven desde vigía.
- **Red de vigía** (`vigia-demo_default`): solo el contenedor `web` se une, con el alias `enfermera24-web`.
- **Red de salida**: `api` y `worker` la usan para descargar el paquete, instalar dependencias y hablar con proveedores.
- **Volumen `codigo`** (`/opt/e24`): versiones instaladas en `versiones/<versión>` y el enlace `actual`. Caddy lo monta en solo lectura.
- **Volumen `secretos`**: lo llena el servicio `secretos` la primera vez (D-13); nada secreto sale del VPS.

## Despliegue de una versión

```mermaid
sequenceDiagram
  participant P as Pasada nocturna
  participant G as kotaru (enfermera24-paquetes)
  participant H as Hostinger API
  participant A as Contenedor api
  P->>P: pruebas en verde, build, empaquetar
  P->>G: publica paquete.tgz y version.txt (con sha256)
  P->>H: reiniciar proyecto enfermera24
  A->>G: version.txt ¿nueva?
  A->>G: paquete.tgz
  A->>A: comprueba sha256, descomprime, npm ci, cambia enlace actual
  A->>A: migraciones con candado, arranca
  P->>H: contenedores sanos
  P->>A: /api/v1/salud muestra la versión nueva
```

Si la descarga o la verificación fallan, el contenedor sigue con la versión anterior. El worker sale solo cuando cambia el enlace `actual` y Docker lo reinicia con el código nuevo; Caddy recarga su configuración con `--watch`.

## Monorepo

| Ruta                    | Qué es                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/web`              | Sitio público y web app de cliente (PWA), Vite + React, estático                                |
| `apps/admin`            | Panel de operaciones, Vite + React, estático, servido en `panel.`                               |
| `apps/mobile-prestador` | App del prestador (Expo SDK 58): acceso con código, ofertas con cuenta atrás y agenda (F1-35)   |
| `apps/mobile-cliente`   | App del cliente (Expo), fase 2                                                                  |
| `services/api`          | API NestJS: toda la lógica de negocio; `src/worker.ts` es el worker                             |
| `packages/config`       | Marca, idiomas, reglas por defecto y hora de La Habana                                          |
| `packages/asignacion`   | Motor de asignación justa, puro y probado por simulación                                        |
| `packages/precios`      | Cálculo de precio y de cancelación (en centavos), festivos cubanos                              |
| `packages/esquemas`     | Validación compartida: provincias, municipios, direcciones, teléfonos                           |
| `packages/textos`       | Textos en español de Cuba e inglés, con claves comprobadas al compilar                          |
| `packages/ui`           | Sistema de diseño accesible: tokens, hoja de estilos y componentes React (contraste AA probado) |
| `deploy/`               | Compose del VPS (plantilla sin secretos), Caddyfile, arranque                                   |
| `scripts/`              | Empaquetado, publicación, cola nocturna, Postgres local                                         |
| `docs/`                 | Especificación, plan, decisiones, arquitectura y el trabajo nocturno                            |

## Módulos del backend (objetivo)

Identidad y acceso; usuarios; pacientes; prestadores y verificación; disponibilidad; catálogo y precios; solicitudes y turnos (máquina de estados); motor de asignación; ejecución y bitácora; pagos y libro contable; liquidaciones; mensajería y notificaciones (outbox); calificaciones; incidencias y disputas; configuración y feature flags; auditoría; analítica.
