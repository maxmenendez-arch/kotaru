# enfermera24

Marketplace gestionado que conecta a familias con enfermeras, enfermeros y cuidadores verificados en Cuba. Operado por LEHA, S.U.R.L. Solo ofrece servicios autorizados: cuidados básicos de enfermería y cuidado de personas.

Esta rama (`enfermera24`) del repositorio `kotaru` es independiente del resto del repositorio (vigía vive en `main`).

## Empezar

```sh
pnpm install
pnpm build
eval "$(sh scripts/pg-local.sh)"   # Postgres de pruebas
pnpm test
DATABASE_URL=postgres://…/e24_demo pnpm semillas   # entorno de demostración con datos sintéticos (D-88)
```

## Documentos

- `docs/especificacion.md`: la especificación del producto.
- `docs/PLAN-FASE1.md`: entendimiento, supuestos, riesgos y plan.
- `docs/DECISIONES.md`: cada decisión y su motivo.
- `docs/ARQUITECTURA.md`: contexto, contenedores y despliegue.
- `docs/DESPLIEGUE.md`: cómo se publica una versión en el VPS.
- `docs/OPERACIONES.md`: procedimientos de coordinación y finanzas (sustitución, incidencia, SOS, conciliación, liquidación).
- `docs/PUBLICACION.md`: borrador de la publicación de las apps (Apklis, Google Play, App Store).
- `docs/nocturno/`: la construcción automática por las noches (procedimiento, cola, bitácora, despliegues).

## Estado

`node scripts/cola.mjs estado` muestra qué está hecho y qué falta.
