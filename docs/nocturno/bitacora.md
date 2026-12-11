# Bitácora de las pasadas nocturnas

Cada pasada añade su entrada al final. Plantilla en `PROCEDIMIENTO.md`.

## 2026-12-10 19:40 (La Habana) · Arranque · hecho

- Qué se hizo: monorepo (API NestJS con salud y migraciones, web y panel estáticos, configuración), plan de la fase 1, decisiones D-01 a D-13, arquitectura, cola de 51 trabajos, empaquetado con sha256, compose del VPS con secretos generados en el propio VPS, DNS de enfermera24.com y panel al VPS de vigía, reenvío en el Caddy de vigía y primer despliegue. Tarea programada «enfermera24 · Construcción nocturna» creada (cada hora de 23:07 a 7:07).
- Pruebas: 11 en verde (configuración; API: salud, OpenAPI, entorno y migraciones contra Postgres local).
- Desplegado: 20261210-2157-99436a8, sana (api, db y redis healthy; /api/v1/salud ok en piloto).
- Decisiones nuevas: D-01 a D-13.
- Pendiente para la siguiente pasada: F0-01 (calidad del monorepo y CI).
