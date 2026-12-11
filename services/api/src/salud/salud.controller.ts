import { Controller, Get, Inject, Optional } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { Entorno } from '../config/entorno';
import { ENTORNO, PG_POOL, REDIS } from '../db/tokens';
import { Publico } from '../identidad/acceso';

type Estado = 'ok' | 'error' | 'sin_configurar';

export interface RespuestaSalud {
  estado: 'ok' | 'degradado';
  version: string;
  entorno: string;
  baseDeDatos: Estado;
  redis: Estado;
  hora: string;
}

/** Endpoint público y sin datos personales: lo usan el healthcheck de Docker y las pasadas nocturnas. */
@ApiTags('salud')
@Publico()
@Controller('salud')
export class SaludController {
  constructor(
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Optional() @Inject(REDIS) private readonly redis?: Redis,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'Estado de la API y sus dependencias' })
  async salud(): Promise<RespuestaSalud> {
    const [baseDeDatos, redis] = await Promise.all([this.probarBase(), this.probarRedis()]);
    return {
      estado: baseDeDatos === 'ok' && redis !== 'error' ? 'ok' : 'degradado',
      version: this.entorno.version,
      entorno: this.entorno.E24_ENTORNO,
      baseDeDatos,
      redis,
      hora: new Date().toISOString(),
    };
  }

  private async probarBase(): Promise<Estado> {
    try {
      await this.pool.query('SELECT 1');
      return 'ok';
    } catch {
      return 'error';
    }
  }

  private async probarRedis(): Promise<Estado> {
    if (!this.redis) return 'sin_configurar';
    try {
      const r = await Promise.race([
        this.redis.ping(),
        new Promise<string>((_, rechazar) => setTimeout(() => rechazar(new Error('timeout')), 2000)),
      ]);
      return r === 'PONG' ? 'ok' : 'error';
    } catch {
      return 'error';
    }
  }
}
