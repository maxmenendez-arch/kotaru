# Diseño de enfermera24

Guía del rediseño «premium» (D-94) para las pasadas que lo continúan (F1-48 y F1-49). Todo lo visual sale de `@e24/ui` (web y panel) y de `apps/mobile-prestador/src/tema.ts` (app del prestador). La marca sigue siendo provisional: se cambia en los tokens, nunca a mano en cada pantalla.

## Principios

- **Calma y confianza.** Fondo marfil, superficies blancas, sombras suaves y cálidas, mucho aire. Un solo color fuerte (petróleo) para la acción principal de cada pantalla; la tinta oscura para bloques que mandan (saludo, cabeceras, barra del panel); el latón solo en detalles gráficos (paso actual, puntos, iconos activos), nunca para texto.
- **Personas mayores primero.** Letra base de 18 px, objetivos táctiles de 48 px (56 px en la acción principal), una decisión por pantalla, foco siempre visible. El color nunca es la única señal: cada estado lleva su texto (`.e24-chip`).
- **Contraste AA comprobado.** Cada combinación de texto y fondo nueva va en `paresDeContraste` (`packages/ui/src/tokens.ts`); la prueba falla si no llega a 4,5 (texto) o 3 (bordes, iconos y foco). En `componentes.css` usa `background:` y `color:` con variables para que la prueba vea el par.
- **Datos caros.** Sin fotos ni imágenes de fondo: ilustraciones con HTML, CSS o SVG en línea. Fuentes autoalojadas (Figtree para texto, Fraunces 600 para títulos; ~38 KB). Primera carga de la web por debajo de 300 KB comprimidos (D-07; el build falla si se pasa).
- **Solo presentación.** Las rondas de diseño no cambian lógica, API ni flujos. Si un texto nuevo hace falta, va en `@e24/textos` en es-CU y en; los textos públicos nuevos quedan «pendiente de validación legal».

## Piezas

| Pieza                                                              | Dónde                                                                                             |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Colores, medidas, sombras, radios y pares de contraste             | `packages/ui/src/tokens.ts` (marca en `packages/config/src/index.ts`)                             |
| Botones, campos, tarjetas, avisos, pasos, decisiones, chips, marca | `packages/ui/src/componentes.css` y los componentes de `packages/ui/src`                          |
| Símbolo y nombre                                                   | `Marca` (`packages/ui/src/Marca.tsx`); `claro` sobre fondos oscuros                               |
| Sitio y web app                                                    | `apps/web/src/estilos.css` (sitio) y `apps/web/src/app/app.css` (web app)                         |
| Panel                                                              | `apps/admin/src/estilos.css` (barra lateral, tablas, indicadores) y `apps/admin/src/Panel.tsx`    |
| App del prestador                                                  | `apps/mobile-prestador/src/tema.ts` y la hoja `e` al final de `apps/mobile-prestador/src/App.tsx` |

## Ver lo que se cambia: stack local con semillas

Nada sale de la máquina y todos los datos son sintéticos. Después de `pnpm install` y `pnpm build`:

```sh
sh scripts/pg-local.sh >/dev/null                      # Postgres de pruebas en :54329
BIN=$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)
runuser -u postgres -- $BIN/createdb -h 127.0.0.1 -p 54329 -U e24 e24_demo
export DATABASE_URL=postgres://e24@127.0.0.1:54329/e24_demo
export E24_CLAVE_DATOS=$(openssl rand -hex 32) E24_SECRETO_JWT=$(openssl rand -hex 32)   # solo en esta máquina
(cd services/api && node dist/semillas/cli.js)
psql() { runuser -u postgres -- $BIN/psql -h 127.0.0.1 -p 54329 -U e24 -d e24_demo -tA -c "$1"; }
# Entradas con código en pantalla (dominio de demostración, D-32) y catálogo activo SOLO en la base local:
psql "UPDATE usuario SET email='cliente@demo.enfermera24.com' WHERE id=(SELECT cliente_id FROM solicitud WHERE estado IN ('confirmada','buscando') GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)"
psql "UPDATE usuario SET email='coordinacion@demo.enfermera24.com', roles=ARRAY['coordinador','administrador','finanzas','verificador','soporte'] WHERE 'coordinador'=ANY(roles)"
psql "UPDATE usuario SET email='prestador@demo.enfermera24.com' WHERE id=(SELECT prestador_id FROM turno WHERE fin > now() AND prestador_id IS NOT NULL LIMIT 1)"
psql "UPDATE servicio_catalogo SET base_legal='Prueba local (sin validez)', activo=true"
(cd services/api && E24_ARCHIVOS_DIR=$(mktemp -d) nohup node dist/main.js > /tmp/e24-api.log 2>&1 &)
(cd apps/web && nohup npx vite --port 5173 --host 127.0.0.1 > /tmp/e24-web.log 2>&1 &)
(cd apps/admin && nohup npx vite --port 5174 --host 127.0.0.1 > /tmp/e24-panel.log 2>&1 &)
# App del prestador (exportación web de Expo apuntando a la API local):
(cd apps/mobile-prestador && EXPO_PUBLIC_API_URL=/api/v1 npx expo export --platform web --output-dir /tmp/e24-prestador-web)
nohup node scripts/servir-estatico.mjs /tmp/e24-prestador-web 5175 > /tmp/e24-prestador.log 2>&1 &
node scripts/capturas-diseno.mjs /tmp/capturas todo      # o web | pedir | seguimiento | tras | cuenta | bitacora | chat | panel | prestador
```

- Vite sirve `@e24/ui` y `@e24/textos` desde su `dist`: tras tocarlos, `pnpm --filter @e24/ui build` (y `@e24/textos`).
- El panel pide 2FA: el script lo configura la primera vez. Para repetir: `psql "DELETE FROM codigo_recuperacion WHERE usuario_id=(SELECT id FROM usuario WHERE email='coordinacion@demo.enfermera24.com'); DELETE FROM usuario_totp WHERE usuario_id=(SELECT id FROM usuario WHERE email='coordinacion@demo.enfermera24.com')"`.
- Si la API dice «demasiados códigos», espera 15 minutos, usa otro usuario de demostración o, solo en la base local, `psql "DELETE FROM codigo_acceso WHERE destino='cliente@demo.enfermera24.com'"`.
- Para `tras` (Tras el turno) el cliente de demostración necesita un turno completado sin calificar: `psql "UPDATE usuario SET email='cliente@demo.enfermera24.com' WHERE id=(SELECT cliente_id FROM solicitud WHERE estado='completada' GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)"` (antes, quita ese email a quien lo tuviera).
- Para `bitacora` (Bitácora con entradas) el cliente de demostración necesita turnos con anotaciones: `psql "UPDATE usuario SET email='cliente@demo.enfermera24.com' WHERE id=(SELECT s.cliente_id FROM bitacora_entrada b JOIN turno tu ON tu.id=b.turno_id JOIN solicitud s ON s.id=tu.solicitud_id GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)"` (antes, quita ese email a quien lo tuviera). Para `chat`, lo mismo con `chat_mensaje` en lugar de `bitacora_entrada`. `cuenta` (Mi cuenta con la baja abierta y la invitación de familiares de la primera persona cuidada) sirve con cualquier cliente. Estos modos capturan el elemento, no la página, y dejan la cabecera sin fijar para que no lo tape.
- Para la explicación de la asignación con candidatos, descartes y ofertas: las semillas no traen ninguna evaluación. Solo en la base local, inserta una fila en `registro_asignacion` (con `orden` y `descartes` en JSON con los nombres de campo de `CandidatoOrden`) y dos en `oferta` para el turno de una solicitud de la cola, y ábrela desde «Asignación» de la Cola (D-104).
- Para Verificación con candidatos: las semillas solo traen prestadores aprobados. Solo en la base local, inserta un `usuario` con `roles=ARRAY['prestador']` y su `prestador` con `estado` `solicitud` o `entrevista` (`nombre`, `sexo`, `tipo`, `municipios` y `servicios`), y filas en `documento_verificacion` (`archivo_ruta`, `archivo_sha256` de 64 caracteres, `tamano` y `tipo_mime`) con estado `pendiente`, `aprobado` o `rechazado`; para «Vencen en los próximos 30 días», `reverificar_antes` o el `vencimiento` de un documento aprobado dentro de 30 días (D-110). El idioma del panel sale del `locale` del contexto de Playwright (`en-US` para inglés).
- Mira las capturas con la herramienta de lectura de imágenes: a 390 px (móvil) y a 1280 o 1440 px; prueba también `en` y la letra al 200 %.

## Lista de revisión de cada pantalla

1. Una acción principal clara (botón petróleo); las secundarias en contorno o texto.
2. Títulos en Fraunces; cifras importantes grandes y con `tabular-nums`.
3. Estados en etiqueta con texto; avisos con su tipo dicho en palabras.
4. Nada se corta ni desborda a 360 px con letra al 200 %.
5. `pnpm verificar` en verde (incluye contraste y presupuesto de peso).
