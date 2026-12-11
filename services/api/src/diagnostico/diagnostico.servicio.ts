import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { Entorno } from '../config/entorno';
import { ENTORNO, PG_POOL } from '../db/tokens';

/** Envíos máximos por conexión y hora: suficiente para repetir pruebas, no para llenar la tabla. */
export const MAX_ENVIOS_POR_HORA = 20;

export const informeDiagnostico = z.object({
  red: z.enum(['datos_moviles', 'wifi', 'otra', 'desconocida']),
  operador: z.string().trim().max(60).optional(),
  nota: z.string().trim().max(500).optional(),
  navegador: z.string().max(300).optional(),
  pruebas: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
        ok: z.boolean(),
        modo: z.enum(['cors', 'opaco', 'imagen']),
        ms: z.number().int().min(0).max(120_000),
        estado: z.number().int().min(0).max(599).optional(),
        kbps: z.number().int().min(0).max(10_000_000).optional(),
        error: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(20),
});
export type InformeDiagnostico = z.infer<typeof informeDiagnostico>;

/** Diagnóstico de conectividad: guarda lo que la página /diagnostico mide desde Cuba. */
@Injectable()
export class DiagnosticoServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** Huella de la IP con una clave del servidor: permite limitar envíos sin guardar la IP. */
  private huella(ip: string): string {
    const clave = this.entorno.E24_SECRETO_JWT ?? 'e24-diagnostico';
    return createHmac('sha256', clave).update(`diagnostico:${ip}`).digest('base64url').slice(0, 22);
  }

  async guardar(d: InformeDiagnostico, ip: string) {
    const huella = this.huella(ip);
    const { rows } = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM diagnostico WHERE huella_ip = $1 AND creado_en > now() - interval '1 hour'`,
      [huella],
    );
    if (rows[0]!.n >= MAX_ENVIOS_POR_HORA)
      throw new HttpException({ error: 'demasiados_intentos' }, HttpStatus.TOO_MANY_REQUESTS);
    const r = await this.pool.query<{ id: string }>(
      `INSERT INTO diagnostico (red, operador, nota, navegador, pruebas, huella_ip) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [d.red, d.operador ?? null, d.nota ?? null, d.navegador ?? null, JSON.stringify(d.pruebas), huella],
    );
    return { id: Number(r.rows[0]!.id) };
  }

  /** Últimos informes y un resumen por servicio (porcentaje de éxito y mediana de tiempo). */
  async listar() {
    const { rows } = await this.pool.query(
      `SELECT id::int, red, operador, nota, navegador, pruebas, creado_en AS "creadoEn"
         FROM diagnostico ORDER BY creado_en DESC LIMIT 100`,
    );
    const resumen = await this.pool.query(
      `SELECT p->>'id' AS servicio, d.red, count(*)::int AS pruebas,
              round(100.0 * avg(CASE WHEN (p->>'ok')::boolean THEN 1 ELSE 0 END))::int AS "porcentajeOk",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY (p->>'ms')::int)::int AS "medianaMs"
         FROM diagnostico d, jsonb_array_elements(d.pruebas) p
        GROUP BY 1, 2 ORDER BY 1, 2`,
    );
    return { resumen: resumen.rows, informes: rows };
  }
}
