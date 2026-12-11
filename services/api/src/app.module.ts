import { randomBytes } from 'node:crypto';
import { type DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { Entorno } from './config/entorno';
import { Cifrador } from './cripto/cifrado';
import { CIFRADOR, ENTORNO, NOTIFICADOR, PG_POOL, REDIS } from './db/tokens';
import { IdentidadController } from './identidad/identidad.controller';
import { IdentidadServicio } from './identidad/identidad.servicio';
import { type Notificador, NotificadorSimulado } from './notificaciones/notificador';
import { SaludController } from './salud/salud.controller';

export interface OpcionesModulo {
  notificador?: Notificador;
}

function crearCifrador(entorno: Entorno): Cifrador {
  if (entorno.E24_CLAVE_DATOS) {
    const anteriores = (entorno.E24_CLAVES_DATOS_ANTERIORES ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return new Cifrador(entorno.E24_CLAVE_DATOS, anteriores);
  }
  // Solo en desarrollo y pruebas (leerEntorno la exige en piloto y producción): clave efímera.
  if (entorno.NODE_ENV !== 'test') console.warn('AVISO: sin E24_CLAVE_DATOS; uso una clave efímera (solo desarrollo)');
  return new Cifrador(randomBytes(32).toString('hex'));
}

/**
 * Monolito modular: cada dominio (identidad, pacientes, prestadores, catálogo, solicitudes,
 * asignación, pagos, bitácora, etc.) se añade como módulo propio. Ver docs/ARQUITECTURA.md.
 */
@Global()
@Module({})
export class AppModule {
  static registrar(entorno: Entorno, pool: Pool, redis?: Redis, opciones: OpcionesModulo = {}): DynamicModule {
    const proveedores: Provider[] = [
      { provide: ENTORNO, useValue: entorno },
      { provide: PG_POOL, useValue: pool },
      { provide: CIFRADOR, useValue: crearCifrador(entorno) },
      { provide: NOTIFICADOR, useValue: opciones.notificador ?? new NotificadorSimulado(entorno.NODE_ENV === 'test') },
      ...(redis ? [{ provide: REDIS, useValue: redis }] : []),
    ];
    return {
      module: AppModule,
      controllers: [SaludController, IdentidadController],
      providers: [...proveedores, IdentidadServicio],
      exports: [...proveedores.map((p) => (p as { provide: symbol }).provide), IdentidadServicio],
    };
  }
}
