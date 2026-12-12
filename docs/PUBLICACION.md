# Guía de publicación de las apps (borrador)

Borrador de la fase 1 (F1-44, D-91), revisado contra el código el 12/12/2026. Publicar es de la fase 2: hoy el sitio es privado (D-06) y el APK no se ha compilado nunca (F1-37 bloqueado, espera la cuenta de Expo). Los requisitos de cada tienda cambian a menudo: antes de publicar hay que comprobarlos en su documentación vigente. Todo lo que es requisito legal o de cuenta queda **pendiente de validación legal**.

## Qué hay que publicar

| App                                         | Hoy                                                                                                   | Canal                                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| App del prestador (`apps/mobile-prestador`) | Expo SDK 58, React Native 0.88. Solo Android (`app.json`: `platforms: ["android","web"]`, sin `ios`). | Apklis (principal en Cuba) y APK firmado en enfermera24.com. Google Play solo si Max lo decide (el prestador está en Cuba). |
| Cliente                                     | Web app instalable (PWA) en `/app`, sin app nativa (`apps/mobile-cliente` es de la fase 2).           | Web. App Store y Google Play cuando exista la app nativa, sobre todo para el pagador en el exterior.                        |
| Panel                                       | Web (`apps/admin`), solo personal.                                                                    | No se publica en tiendas.                                                                                                   |

## Datos de la app del prestador

- Paquete Android: `com.enfermera24.prestador`. Nombre visible: «enfermera24 Prestadores». Versión `0.1.0`, `versionCode` 1, ambos en `app.json` (`eas.json` usa `appVersionSource: local`). **Cada publicación sube `versionCode`**; las tiendas rechazan uno repetido.
- API: `EXPO_PUBLIC_API_URL`, por defecto `https://enfermera24.com/api/v1`. La API tiene que seguir siendo compatible con las versiones viejas: en Apklis y en el APK web las actualizaciones llegan despacio.
- Tamaño: menos de 30 MB (D-66). Solo `arm64-v8a` y `armeabi-v7a`, R8 y recorte de recursos. `node scripts/comprobar-apk.mjs <apk>` lo comprueba (sale con 0 si está bien).
- Permisos: no pide ubicación, cámara ni micrófono. Bloquea `RECORD_AUDIO`, `SYSTEM_ALERT_WINDOW` y el almacenamiento externo. `allowBackup: false` y base local cifrada con SQLCipher.
- SDK: no fija `minSdk` ni `targetSdk`, así que usa los de React Native 0.88 (24 y 36). La especificación pide Android 8 (API 26) o superior: decidir si se fija con `expo-build-properties`.
- **Falta para publicar:** icono, icono adaptable y pantalla de inicio (no hay ninguna imagen en el repositorio); textos e imágenes de tienda; push real (no hay `expo-notifications` ni proveedor elegido); actualizaciones por aire (`expo-updates`) y versión mínima forzable, que pide la especificación; páginas legales públicas (términos, privacidad, contrato del prestador), que hoy no existen.

## 1. Compilar y firmar

1. Requisito de Max (F1-37, `docs/APK.md`): cuenta de Expo a nombre de LEHA, S.U.R.L. y su token como secreto `EXPO_TOKEN` en GitHub (recomendado), o abrir en la sesión los dominios de Android y Gradle.
2. `eas init` una vez (añade `owner` y `extra.eas.projectId` a `app.json`).
3. `eas build --profile apk --platform android --non-interactive` (perfil `apk`: release, `assembleRelease`).
4. **Clave de firma.** EAS la genera y la guarda en la cuenta de Expo. Descargar una copia (`eas credentials`) y guardarla fuera del repositorio, que es público (D-01), con su contraseña en el gestor de Max. **Perderla impide publicar actualizaciones** con el mismo paquete en Apklis y en el APK web. `.gitignore` ya excluye `*.jks` y `*.keystore`.
5. Comprobar el tamaño con `scripts/comprobar-apk.mjs`, probar en un Android real el recorrido sin red, la sincronización y el PDF compartido, y anotar la versión en `docs/nocturno/despliegues.md`.
6. Para Google Play hará falta un perfil nuevo con `buildType: app-bundle` (AAB) y la firma de apps de Google Play; para App Store, la sección `ios` con `bundleIdentifier` y un perfil de iOS.

## 2. APK en enfermera24.com

- Solo cuando el sitio deje de ser privado (D-06, decisión de Max).
- Servirlo desde Caddy en una ruta fija (por ejemplo `/descargas/enfermera24-prestador.apk`) con su suma SHA-256 publicada al lado, para que el prestador pueda comprobarlo. Hoy no existe ninguna ruta.
- Explicar en la página cómo permitir «instalar apps de origen desconocido» y cómo actualizar sin desinstalar (misma firma, `versionCode` mayor).

## 3. Apklis

- Cuenta de desarrollador a nombre de LEHA, S.U.R.L.: la abre Max. Requisitos para una S.U.R.L.: **pendiente de validación legal**.
- Subir el APK firmado (no AAB), con nombre, descripción en español, capturas, icono, categoría y política de privacidad.
- Comprobar en la documentación de Apklis: tamaño máximo, revisión previa, si la app puede ser gratuita sin cobros dentro de ella (los cobros van por la web y TropiPay, no por la tienda) y el plazo de revisión.
- Cada actualización: subir `versionCode` y volver a subir el APK con la misma firma.

## 4. Google Play

- Cuenta de desarrollador de una organización a nombre de una entidad en un país habilitado: **pendiente de validación legal** (especificación, «Pendientes legales»; Google Play no está disponible en Cuba).
- Comprobar en la documentación vigente: formato AAB, nivel de API objetivo mínimo del año, verificación de la cuenta, pruebas cerradas previas para cuentas nuevas, formulario de seguridad de los datos, clasificación de contenido, y política de borrado de cuenta (la app ya tiene «Mi cuenta» con exportación y baja: `GET /yo/datos` y `POST /yo/baja`, D-78 a D-80).
- Ficha: textos en español e inglés, capturas, icono de 512 px, gráfico destacado y enlace a la política de privacidad pública.
- Salud: la app trata datos de salud (bitácora de cuidados). Revisar la política de apps de salud y declarar que no ofrece diagnóstico ni tratamiento médico.

## 5. App Store

- Solo con la app nativa del cliente (fase 2) o si se decide llevar a iOS la del prestador.
- Apple Developer Program a nombre de una entidad en un país habilitado: **pendiente de validación legal**.
- Comprobar en la documentación vigente: etiquetas de privacidad, borrado de cuenta dentro de la app, inicio de sesión de prueba para el revisor, y que los pagos de servicios prestados fuera de la app pueden ir por la pasarela propia y no por compras dentro de la app.
- Compilar con EAS para iOS y enviar con `eas submit`.

## 6. Textos de tienda

- Solo los servicios del catálogo autorizado; nada de diagnóstico, medicación ni actos médicos. El Decreto-Ley 91/2024 obliga a que el área legal revise todo texto público, también el de las tiendas: **pendiente de validación legal**.
- Mismo nombre, marca y colores que el sitio (`packages/config`: enfermera24, LEHA, S.U.R.L., primario #0B6E6E).

## Lista para el día de publicar

- [ ] Max abre las cuentas (Expo, Apklis y, si se decide, Google Play y Apple) y legal valida los requisitos.
- [ ] Páginas legales públicas en el sitio y el sitio público (D-06).
- [ ] Icono, pantalla de inicio, capturas y textos de tienda revisados por legal.
- [ ] Push real y actualizaciones por aire, o decidir publicar sin ellas.
- [ ] APK compilado, firmado, de menos de 30 MB y probado en un Android real; copia de la clave de firma fuera del repositorio.
- [ ] Números de emergencia verificados (ver `docs/OPERACIONES.md`).
