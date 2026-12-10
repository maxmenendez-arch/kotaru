import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { Entorno } from './config/entorno';
import { ENTORNO, PG_POOL, REDIS } from './db/tokens';
import { SaludController } from './salud/salud.controller';

/**
 * Monolito modular: cada dominio (identidad, pacientes, prestadores, catálogo, solicitudes,
 * asignación, pagos, bitácora, etc.) se añade como módulo propio. Ver docs/ARQUITECTURA.md.
 */
@Global()
@Module({})
export class AppModule {
  static registrar(entorno: Entorno, pool: Pool, redis?: Redis): DynamicModule {
    const proveedores = [
      { provide: ENTORNO, useValue: entorno },
      { provide: PG_POOL, useValue: pool },
      ...(redis ? [{ provide: REDIS, useValue: redis }] : []),
    ];
    return {
      module: AppModule,
      controllers: [SaludController],
      providers: proveedores,
      exports: proveedores.map((p) => p.provide),
    };
  }
}
