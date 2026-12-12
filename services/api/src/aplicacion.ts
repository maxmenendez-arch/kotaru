import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { marca } from '@e24/config';
import { AppModule, type OpcionesModulo } from './app.module';
import { TAMANO_MAXIMO } from './archivos/almacen';
import { ponerCabeceras } from './comun/entradas';
import type { Entorno } from './config/entorno';

/** Redes privadas en las que confiamos como proxy (Caddy de vigía → Caddy de enfermera24 → API). */
const PROXIES_CONFIABLES = ['127.0.0.1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1', 'fc00::/7'];

export const PREFIJO_API = 'api/v1';

export async function crearAplicacion(
  entorno: Entorno,
  pool: Pool,
  redis?: Redis,
  opciones: OpcionesModulo = {},
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.registrar(entorno, pool, redis, opciones),
    new FastifyAdapter({ trustProxy: PROXIES_CONFIABLES, bodyLimit: 1_048_576 }),
    { logger: entorno.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'] },
  );
  // Documentos y fotos llegan como cuerpo binario (sin multipart): más simple para la app sin conexión.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: TAMANO_MAXIMO },
      (_peticion: unknown, cuerpo: Buffer, listo: (e: Error | null, c?: Buffer) => void) => listo(null, cuerpo),
    );
  // Cabeceras de seguridad en todas las respuestas, también las de error (F1-38): sin caché de datos personales.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onSend', async (_peticion: unknown, respuesta: Parameters<typeof ponerCabeceras>[0], cuerpo: unknown) => {
      ponerCabeceras(respuesta);
      return cuerpo;
    });
  app.setGlobalPrefix(PREFIJO_API);
  app.enableShutdownHooks();

  // OpenAPI: el contrato tipado de la API. Fuera de producción se publica en /api/v1/docs.
  const documento = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle(`API de ${marca.nombre}`)
      .setDescription('Contrato de la API v1. Compatible hacia atrás: las apps de Apklis y APK se actualizan despacio.')
      .setVersion(entorno.version)
      .addBearerAuth()
      .build(),
  );
  if (entorno.E24_ENTORNO !== 'produccion') SwaggerModule.setup(`${PREFIJO_API}/docs`, app, documento);
  return app;
}
