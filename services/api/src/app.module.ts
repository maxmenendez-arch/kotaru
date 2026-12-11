import { randomBytes } from 'node:crypto';
import { type DynamicModule, Global, Module, type Provider, type Type } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { Entorno } from './config/entorno';
import { Cifrador } from './cripto/cifrado';
import { CatalogoController } from './catalogo/catalogo.controller';
import { CatalogoServicio } from './catalogo/catalogo.servicio';
import { ConfiguracionController } from './configuracion/configuracion.controller';
import { ConfiguracionServicio } from './configuracion/configuracion.servicio';
import { CIFRADOR, ENTORNO, FIRMA_TOKENS, NOTIFICADOR, PG_POOL, REDIS } from './db/tokens';
import { GuardiaAcceso } from './identidad/acceso';
import { IdentidadController, YoController } from './identidad/identidad.controller';
import { DobleFactorServicio } from './identidad/doble-factor.servicio';
import { IdentidadServicio } from './identidad/identidad.servicio';
import { SesionesServicio } from './identidad/sesiones.servicio';
import { FirmaTokens } from './identidad/tokens';
import { type Notificador, NotificadorSimulado } from './notificaciones/notificador';
import { InvitacionesController, PacientesController } from './pacientes/pacientes.controller';
import { PacientesServicio } from './pacientes/pacientes.servicio';
import { SaludController } from './salud/salud.controller';

export interface OpcionesModulo {
  notificador?: Notificador;
  /** Solo para pruebas: controladores adicionales. */
  controladoresExtra?: Type[];
}

const efimera = (entorno: Entorno, que: string) => {
  // Solo en desarrollo y pruebas: leerEntorno exige los secretos en piloto y producción.
  if (entorno.NODE_ENV !== 'test') console.warn(`AVISO: sin ${que}; uso un valor efímero (solo desarrollo)`);
  return randomBytes(32).toString('hex');
};

function crearCifrador(entorno: Entorno): Cifrador {
  if (!entorno.E24_CLAVE_DATOS) return new Cifrador(efimera(entorno, 'E24_CLAVE_DATOS'));
  const anteriores = (entorno.E24_CLAVES_DATOS_ANTERIORES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Cifrador(entorno.E24_CLAVE_DATOS, anteriores);
}

/**
 * Monolito modular: cada dominio (identidad, pacientes, prestadores, catálogo, solicitudes,
 * asignación, pagos, bitácora, etc.) se añade como módulo propio. Ver docs/ARQUITECTURA.md.
 * El acceso está cerrado por defecto (GuardiaAcceso): cada endpoint declara quién lo usa.
 */
@Global()
@Module({})
export class AppModule {
  static registrar(entorno: Entorno, pool: Pool, redis?: Redis, opciones: OpcionesModulo = {}): DynamicModule {
    const proveedores: Provider[] = [
      { provide: ENTORNO, useValue: entorno },
      { provide: PG_POOL, useValue: pool },
      { provide: CIFRADOR, useValue: crearCifrador(entorno) },
      {
        provide: FIRMA_TOKENS,
        useValue: new FirmaTokens(entorno.E24_SECRETO_JWT ?? efimera(entorno, 'E24_SECRETO_JWT')),
      },
      { provide: NOTIFICADOR, useValue: opciones.notificador ?? new NotificadorSimulado(entorno.NODE_ENV === 'test') },
      ...(redis ? [{ provide: REDIS, useValue: redis }] : []),
    ];
    const servicios = [
      IdentidadServicio,
      SesionesServicio,
      DobleFactorServicio,
      ConfiguracionServicio,
      CatalogoServicio,
      PacientesServicio,
    ];
    return {
      module: AppModule,
      controllers: [
        SaludController,
        IdentidadController,
        YoController,
        ConfiguracionController,
        CatalogoController,
        PacientesController,
        InvitacionesController,
        ...(opciones.controladoresExtra ?? []),
      ],
      providers: [...proveedores, ...servicios, { provide: APP_GUARD, useClass: GuardiaAcceso }],
      exports: [...proveedores.map((p) => (p as { provide: symbol }).provide), ...servicios],
    };
  }
}
