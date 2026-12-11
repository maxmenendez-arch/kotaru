# Conectividad desde Cuba — informe

Estado: **pendiente de medir** (hace falta que Max abra la página desde Cuba).

La especificación pide probar cada dependencia desde una conexión cubana antes de elegirla
(algunos servicios en la nube bloquean el tráfico desde Cuba). Este documento recoge cómo se
mide y, cuando existan, los resultados.

## Cómo medir (5 minutos)

1. Con el teléfono en **datos móviles** (Wi-Fi apagado), abrir `https://enfermera24.com/diagnostico`
   e introducir el usuario `vista` y la contraseña de la vista previa.
2. Marcar «Datos móviles», escribir el operador (p. ej. «Cubacel 4G») y pulsar «Empezar las pruebas».
   Tarda menos de un minuto y gasta unos 70 KB.
3. Repetir con **Wi-Fi** (casa, zona Wi-Fi pública o trabajo), marcando «Wi-Fi».
4. Si se puede, repetir en otro momento del día y en otra provincia.

Cada envío se guarda solo (sin datos personales; la IP se guarda como huella para limitar envíos).
El resumen está en `GET /api/v1/diagnostico` (personal con 2FA) y se pasará a esta tabla.

## Qué se prueba

| Prueba             | Para qué se usa                                    | Modo   | Qué significa un fallo                                   |
| ------------------ | -------------------------------------------------- | ------ | -------------------------------------------------------- |
| `api`              | Toda la app (VPS en Hostinger)                     | CORS   | La app no funciona desde esa conexión                    |
| `descarga`         | Velocidad real (64 KB incompresibles)              | CORS   | Conexión muy lenta: revisar pesos de página              |
| `github_raw`       | Descarga de paquetes de la app (solo el servidor)  | CORS   | Informativo: el servidor no está en Cuba                 |
| `tropipay_sandbox` | Pasarela de pago en pruebas                        | opaco  | El cliente en Cuba no podría pagar en pruebas            |
| `tropipay`         | Pasarela de pago real                              | opaco  | El cliente en Cuba no podría abrir el enlace             |
| `osm`              | Teselas de mapas (OpenStreetMap)                   | imagen | Hay que servir teselas propias o en caché                |
| `fcm`              | Avisos push en Android (Firebase)                  | opaco  | Push no fiable: reforzar SMS (ya previsto)               |
| `expo_push`        | Avisos push vía Expo                               | opaco  | Ídem                                                     |
| `sms_twilio`       | Ejemplo de proveedor de SMS (candidato por elegir) | opaco  | Informativo: el SMS lo envía el servidor, no el teléfono |

**Límites de la medición.** Las pruebas «opacas» (servicios que no permiten leer su respuesta
desde otra web) solo dicen si el servidor contestó: un bloqueo por país suele verse como error de
red o tiempo agotado, pero una respuesta opaca no descarta un «403 prohibido». Para la pasarela,
la prueba definitiva es abrir un enlace de pago real de TropiPay desde Cuba (trabajo F1-18).
Lo que envía el servidor (SMS, push, correo) se prueba además desde el VPS, que no está en Cuba.

## Resultados

| Fecha | Red | Operador / lugar | api | descarga (kbit/s) | tropipay | osm | fcm | expo | Notas |
| ----- | --- | ---------------- | --- | ----------------- | -------- | --- | --- | ---- | ----- |
|       |     |                  |     |                   |          |     |     |      |       |

## Decisiones que dependen de esto

- Mapas: teselas de OpenStreetMap directas o caché propia en el VPS.
- Avisos: si push falla, el SMS es obligatorio para todo evento crítico (ya es la regla).
- Proveedor de SMS: elegir uno que entregue en Cuba (ETECSA) y probarlo con un número real.
- Pasarela: confirmar que el enlace de pago de TropiPay abre desde Cuba y con qué tarjetas.
