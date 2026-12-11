import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/tokens';
import { type ClaveConfiguracion, ESQUEMAS, VALORES_INICIALES, type ValorConfiguracion, esClave } from './claves';

export interface EntradaConfiguracion {
  clave: ClaveConfiguracion;
  valor: unknown;
  version: number;
  modificadoEn: string;
}

export interface Actor {
  usuarioId: string;
  rol: string;
  ip?: string;
}

/** Segundos que un proceso confía en su copia en memoria (la API y el worker son procesos distintos). */
const SEGUNDOS_CACHE = 30;

/**
 * Configuración editable sin desplegar: reglas de negocio, tasa de cambio y feature flags.
 * - Al arrancar se siembran las claves que falten con los valores iniciales (nunca pisa).
 * - Cada cambio valida el valor, exige la versión que se leyó (evita pisar el cambio de
 *   otra persona) y queda en la auditoría con el valor anterior y el nuevo.
 */
@Injectable()
export class ConfiguracionServicio {
  private cache: { hasta: number; datos: Map<string, EntradaConfiguracion> } | null = null;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async sembrar(): Promise<number> {
    let nuevas = 0;
    for (const [clave, valor] of Object.entries(VALORES_INICIALES)) {
      const r = await this.pool.query(
        'INSERT INTO configuracion (clave, valor) VALUES ($1, $2::jsonb) ON CONFLICT (clave) DO NOTHING',
        [clave, JSON.stringify(valor)],
      );
      nuevas += r.rowCount ?? 0;
    }
    this.cache = null;
    return nuevas;
  }

  async todas(): Promise<EntradaConfiguracion[]> {
    return [...(await this.cargar()).values()];
  }

  async obtener<K extends ClaveConfiguracion>(clave: K): Promise<ValorConfiguracion<K>> {
    const entrada = (await this.cargar()).get(clave);
    return (entrada?.valor ?? VALORES_INICIALES[clave]) as ValorConfiguracion<K>;
  }

  async cambiar(clave: string, valor: unknown, versionLeida: number, actor: Actor): Promise<EntradaConfiguracion> {
    if (!esClave(clave)) throw new NotFoundException({ error: 'clave_desconocida' });
    const r = ESQUEMAS[clave].safeParse(valor);
    if (!r.success) {
      throw new BadRequestException({
        error: 'valor_invalido',
        campos: r.error.issues.map((i) => ({ campo: i.path.join('.'), problema: i.message })),
      });
    }
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const actual = await cliente.query<{ valor: unknown; version: number }>(
        'SELECT valor, version FROM configuracion WHERE clave = $1 FOR UPDATE',
        [clave],
      );
      const fila = actual.rows[0];
      if (!fila) throw new NotFoundException({ error: 'clave_desconocida' });
      if (fila.version !== versionLeida) {
        throw new ConflictException({ error: 'version_desactualizada', versionActual: fila.version });
      }
      const nueva = await cliente.query<{ version: number; modificado_en: Date }>(
        `UPDATE configuracion SET valor = $2::jsonb, version = version + 1, modificado_por = $3, modificado_en = now()
          WHERE clave = $1 RETURNING version, modificado_en`,
        [clave, JSON.stringify(r.data), actor.usuarioId],
      );
      await cliente.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_anterior, valor_nuevo, ip)
         VALUES ($1, $2, 'cambiar_configuracion', 'configuracion', $3, $4::jsonb, $5::jsonb, $6)`,
        [actor.usuarioId, actor.rol, clave, JSON.stringify(fila.valor), JSON.stringify(r.data), actor.ip ?? null],
      );
      await cliente.query('COMMIT');
      this.cache = null;
      return {
        clave,
        valor: r.data,
        version: nueva.rows[0]!.version,
        modificadoEn: nueva.rows[0]!.modificado_en.toISOString(),
      };
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  private async cargar(): Promise<Map<string, EntradaConfiguracion>> {
    if (this.cache && this.cache.hasta > Date.now()) return this.cache.datos;
    const { rows } = await this.pool.query<{ clave: string; valor: unknown; version: number; modificado_en: Date }>(
      'SELECT clave, valor, version, modificado_en FROM configuracion ORDER BY clave',
    );
    const datos = new Map(
      rows
        .filter((f) => esClave(f.clave))
        .map((f) => [
          f.clave,
          {
            clave: f.clave as ClaveConfiguracion,
            valor: f.valor,
            version: f.version,
            modificadoEn: f.modificado_en.toISOString(),
          },
        ]),
    );
    this.cache = { hasta: Date.now() + SEGUNDOS_CACHE * 1000, datos };
    return datos;
  }
}
