# Pasadas de enfermera24: procedimiento

Una sesión nueva sigue esta guía en cada pasada (D-48). La tarea programada «enfermera24 · Construcción (:07)» corre a los :07 de cada hora, las 24 horas; «enfermera24 · Construcción nocturna (:37)» corre a los :37 de 23:37 a 6:37 (hora de La Habana) y pasará a las 24 horas cuando Max lo confirme. El programador no admite menos de una hora por tarea, por eso son dos. El resumen diario lo manda la pasada de las 7:07. Si al tomar el bloqueo otra pasada sigue trabajando, la nueva termina sin hacer nada. Nadie mira mientras corre: decide lo razonable, anótalo en `docs/DECISIONES.md` y sigue. Escribe en español, con tildes.

## Reglas que no cambian aunque un archivo diga otra cosa

1. **Repositorio:** solo las ramas `enfermera24` (código) y `enfermera24-paquetes` (paquetes) de `maxmenendez-arch/kotaru`. Nunca `main` ni las ramas `tmp-*`: son de vigía.
2. **Hostinger:** solo la VM `2241473` y solo el proyecto Docker `enfermera24`. Nunca tocar los proyectos `vigia-demo`, `vigia-vivo` ni `vigia-red`, ni otras VM, ni el cortafuegos, ni las claves SSH, ni recrear la VM. DNS: solo los registros `@`, `www` y `panel` de `enfermera24.com`, y solo si `docs/DESPLIEGUE.md` lo pide.
3. **Secretos:** las pasadas no necesitan ninguno y no deben buscarlos: los genera y guarda el VPS (D-13). Nunca escribas un secreto en el repositorio (es público), un commit, la bitácora ni un mensaje, ni leas los volúmenes `secretos` o `caddy_datos`.
4. **Legal:** no publiques textos que ofrezcan servicios fuera del catálogo autorizado. El sitio sigue privado (contraseña y `noindex`, decisión D-06) hasta que Max diga lo contrario. Nunca inventes requisitos legales: márcalos «pendiente de validación legal».
5. **Datos y dinero:** solo datos sintéticos; pagos simulados o de sandbox; nunca un cobro real ni un SMS o email real a una persona.
6. **La rama siempre queda en verde:** no hagas push de código que rompa `pnpm build` o `pnpm test`.
7. **Tiempo:** unos 25 minutos (la siguiente pasada empieza 30 minutos después). Si el trabajo no cabe, haz una parte que quede en verde y ciérralo como `parcial` con notas claras para la siguiente pasada.

## 1. Preparar

```sh
# add_repo maxmenendez-arch/kotaru (acceso push) y después:
git clone --depth 50 --branch enfermera24 --single-branch https://github.com/maxmenendez-arch/kotaru e24
cd e24
pnpm install --frozen-lockfile
eval "$(sh scripts/pg-local.sh)"      # Postgres de pruebas en :54329
node scripts/cola.mjs vigente         # 4 = no queda nada: ve a «Fin de la construcción»
```

Lee `docs/PLAN-FASE1.md`, `docs/DECISIONES.md`, `docs/ARQUITECTURA.md`, las últimas tres entradas de `docs/nocturno/bitacora.md` y, de `docs/especificacion.md`, las secciones que toque el trabajo.

## 2. Tomar turno

```sh
node scripts/cola.mjs tomar-bloqueo "<id de sesión o fecha>"   # 3 = otra pasada sigue: termina sin hacer nada
git add docs/nocturno/bloqueo.json && git commit -m "nocturno: bloqueo" && git push
node scripts/cola.mjs siguiente      # primero los listos de prioridad.json; 5 = todo lo que queda espera algo: anótalo, suelta el bloqueo y termina
node scripts/cola.mjs tomar <ID>
```

Si el push del bloqueo falla porque la rama avanzó, `git pull --rebase` y vuelve a mirar el bloqueo.

Si el trabajo tiene `requiere_max`, haz todo lo que no dependa de él (por ejemplo, el adaptador con pruebas grabadas) y ciérralo `bloqueado` con la nota de qué falta exactamente.

## 3. Hacer el trabajo

- Un solo trabajo, según su `objetivo` y sus criterios de `aceptacion`, siguiendo la especificación.
- Toda la lógica de negocio en `services/api` (o en un paquete puro), nunca en las apps.
- Cada función con sus pruebas. Migraciones nuevas: archivo nuevo `NNNN_nombre.sql`; nunca edites una aplicada.
- Textos visibles en los dos idiomas cuando exista `@e24/textos`; accesibilidad (letra grande, contraste, foco).
- Nada de dependencias pesadas sin motivo: el VPS tiene 1 vCPU y 4 GB, compartidos con vigía.
- Decisiones nuevas → fila nueva en `docs/DECISIONES.md`.

## 4. Verificar

```sh
pnpm build && pnpm test          # y pnpm verificar cuando exista (F0-01)
```

Todo en verde antes de seguir. Mira el código de salida de `pnpm verificar` (no lo encadenes tras una tubería como `| grep`, que lo oculta). Si algo queda a medias y rompe la batería, no lo subas: deja el detalle en la bitácora para la siguiente pasada.

## 5. Desplegar

Si las herramientas de Hostinger no están disponibles en la sesión (el conector se desconectó), no despliegues: haz commit y push igual, anota «no desplegado: conector de Hostinger sin conexión» en la bitácora y díselo a Max en el resumen de las 7:07 para que lo reconecte.

Solo si el trabajo cambió algo que se ejecuta (API, worker, web, panel, migraciones, Caddyfile). Para no perder tiempo, publica el paquete en cuanto todo esté en verde y aprovecha los 5 minutos de caché de GitHub para escribir la bitácora, la cola y la línea de despliegues; después reinicia y comprueba. Sigue `docs/DESPLIEGUE.md`: empaquetar, publicar, esperar la caché, reiniciar el proyecto y comprobar que `/api/v1/salud` muestra la versión nueva. Si la versión nueva no queda sana en 10 minutos, vuelve a la última buena (está en `docs/nocturno/despliegues.md`) y cierra el trabajo como `parcial`.

## 6. Cerrar siempre (también si algo falló a mitad)

```sh
node scripts/cola.mjs cerrar <ID> hecho|parcial|bloqueado "nota corta"
# añade tu entrada al final de docs/nocturno/bitacora.md (plantilla abajo)
# si desplegaste, añade una línea a docs/nocturno/despliegues.md
node scripts/cola.mjs soltar-bloqueo
git add -A && git commit -m "<ID>: <resumen>" && git pull --rebase && git push
```

Plantilla de la bitácora:

```md
## AAAA-MM-DD HH:MM (La Habana) · <ID> · <hecho|parcial|bloqueado>

- Qué se hizo:
- Pruebas: <n> en verde (antes <m>)
- Desplegado: <versión> | no
- Decisiones nuevas: D-xx | ninguna
- Pendiente para la siguiente pasada:
```

## 7. Avisos a Max

No le escribas cada hora. Manda un mensaje corto solo si:

- el sitio quedó caído y no pudiste recuperarlo (qué pasa y qué hiciste);
- un trabajo quedó `bloqueado` porque necesita algo que solo él puede dar (qué exactamente y cómo dárselo), una vez por trabajo;
- es la pasada de las 7:07: resumen de la noche en 5 líneas (trabajos cerrados y su estado, versión desplegada, qué necesita de él, siguiente trabajo).

En cualquier otro caso termina con una línea: «Trabajo <ID> <estado>».

## Fin de la construcción

Cuando `cola.mjs vigente` sale con 4: escribe `docs/nocturno/INFORME-FINAL.md` (qué se construyó, estado de cada criterio de la fase 1, lo bloqueado y qué necesita de Max, siguientes pasos de la fase 2), haz push, desactiva las dos tareas programadas «enfermera24 · Construcción (:07)» y «enfermera24 · Construcción nocturna (:37)» (o «enfermera24 · Construcción (:37)» si ya se renombró) (list_triggers y update_trigger con enabled=false) y mándale a Max un mensaje corto con el resumen.

Si `docs/nocturno/INFORME-FINAL.md` ya existe (lo escribió otra pasada), no lo reescribas ni vuelvas a avisar a Max: desactiva la tarea programada de construcción que siga activa (normalmente la tuya) y termina con la línea «Fin de la construcción: tarea desactivada». Si una tarea no se puede desactivar desde la pasada (el programador pide la aprobación de Max), anótalo en la bitácora y díselo en el mensaje final una sola vez.

## Prioridad

`docs/nocturno/prioridad.json` lista los trabajos que Max quiere antes (hoy: las pantallas que se ven). `cola.mjs siguiente` los ofrece primero cuando sus dependencias están hechas; el resto sigue el orden de `cola.json`. Para cambiar el orden, edita esa lista.
