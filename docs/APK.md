# APK de la app del prestador (Apklis y descarga directa)

Trabajo F1-37 · decisión D-66. Criterio de la fase 1: **APK de menos de 30 MB** (especificación, «Tamaño del APK»).

## Qué ya está preparado

- `apps/mobile-prestador/eas.json`: perfil `apk` (APK de release con `:app:assembleRelease`, distribución interna, versión tomada de `app.json`) y perfil `desarrollo` (cliente de desarrollo en APK de depuración, para probar SQLCipher en un Android real: Expo Go no lo trae).
- `apps/mobile-prestador/app.json`: paquete `com.enfermera24.prestador`, `versionCode` 1, sin copia de seguridad de Android (la cola cifrada y la clave del Keystore no deben salir del teléfono), permisos que la app no usa bloqueados (micrófono, ventanas superpuestas, almacenamiento externo) y `expo-build-properties` con:
  - solo `arm64-v8a` y `armeabi-v7a` (los teléfonos Android que circulan en Cuba; sin `x86` ni `x86_64`, que solo usan los emuladores y casi duplican el peso de las librerías nativas);
  - R8 (minificado) y recorte de recursos en release, PNG comprimidos y el paquete de JavaScript comprimido.
- `scripts/comprobar-apk.mjs`: comprueba un APK ya compilado sin descomprimirlo: que es un APK (trae `AndroidManifest.xml` y `classes.dex`), que pesa menos de 30 000 000 bytes y que solo trae esas dos arquitecturas. Sale con 0 si cumple, 1 si no y 2 si no lo puede leer.

  ```sh
  node scripts/comprobar-apk.mjs enfermera24-prestador.apk
  ```

## Qué falta y por qué (necesita a Max)

Las pasadas nocturnas no pueden compilar el APK: la red de la sesión solo llega a los registros de paquetes y a GitHub, y compilar necesita una de estas dos cosas:

1. **Cuenta de Expo (recomendada).** Crear una cuenta gratuita en expo.dev (a nombre de LEHA, S.U.R.L.), crear un token de acceso (expo.dev → Account settings → Access tokens) y guardarlo como secreto `EXPO_TOKEN` del repositorio en GitHub (Settings → Secrets and variables → Actions). Con eso, un flujo de GitHub Actions puede lanzar `eas build --profile apk --platform android --non-interactive` y dejar el APK como artefacto, sin que el token pase nunca por el repositorio ni por una pasada.
2. **O permitir la compilación local** en la sesión: abrir en la lista de dominios permitidos los de Android y Gradle (`dl.google.com`, `maven.google.com`, `services.gradle.org`, `plugins.gradle.org`, `repo.maven.apache.org`) y un JDK 17 con el SDK de Android. Es más lento (1 vCPU) y más frágil que EAS.

Además, antes de publicar en Apklis (no para compilar): la **clave de firma** del APK. EAS la genera y la guarda en la cuenta de Expo; si se compila en local, hay que generarla una vez y guardarla fuera del repositorio. Perderla impide publicar actualizaciones con el mismo paquete. La cuenta de desarrollador en Apklis la tiene que abrir Max (pendiente de validación legal: requisitos de Apklis para una S.U.R.L.).

## Después de compilar

1. `node scripts/comprobar-apk.mjs <apk>` → debe salir con 0.
2. Instalarlo en un Android real y probar el recorrido sin red (check-in, nota y check-out quedan pendientes y llegan al volver la red).
   Probar también en el teléfono «Ganancias» → «Descargar el comprobante (PDF)»: se escribe en la caché de la app y abre el menú de compartir (`expo-file-system` y `expo-sharing`, D-70); en el simulador web solo se probó la descarga.
3. Subirlo a Apklis y a la descarga directa del sitio (cuando el sitio deje de ser privado, D-06).
