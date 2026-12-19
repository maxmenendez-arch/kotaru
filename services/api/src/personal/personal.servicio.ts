import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { PG_POOL } from '../db/tokens';
import { normalizarDestino } from '../identidad/identidad.servicio';
import type { Identidad } from '../identidad/tokens';

/** Roles del personal que la administración puede dar o quitar desde el panel (D-118). */
export const ROLES_ASIGNABLES = ['coordinador', 'verificador', 'soporte', 'finanzas', 'administrador'] as const;
export type RolAsignable = (typeof ROLES_ASIGNABLES)[number];

export const cambioRol = z.object({
  /** Email o teléfono de la cuenta (si aún no existe, se crea y entra con código como siempre). */
  destino: z.string().trim().min(3).max(200),
  rol: z.enum(ROLES_ASIGNABLES),
  accion: z.enum(['dar', 'quitar']),
});

export interface MiembroPersonal {
  id: string;
  email: string | null;
  telefono: string | null;
  roles: string[];
  estado: string;
  dobleFactor: boolean;
}

/**
 * Personal del panel (D-118): quién tiene qué rol y darlo o quitarlo. Solo la administración.
 * Cada cambio queda en la auditoría; quitar un rol cierra las sesiones de esa cuenta. Nadie se
 * quita a sí mismo el rol de administración y siempre queda al menos una cuenta que lo tiene.
 * Quien recibe un rol del personal configura el doble factor en su siguiente entrada al panel.
 */
@Injectable()
export class PersonalServicio {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async listar(): Promise<MiembroPersonal[]> {
    const { rows } = await this.pool.query<MiembroPersonal>(
      `SELECT u.id, u.email, u.telefono, u.roles, u.estado,
              EXISTS (SELECT 1 FROM usuario_totp t WHERE t.usuario_id = u.id AND t.confirmado_en IS NOT NULL) AS "dobleFactor"
         FROM usuario u
        WHERE u.roles && $1::text[]
        ORDER BY u.creado_en`,
      [ROLES_ASIGNABLES],
    );
    return rows;
  }

  async cambiar(yo: Identidad, d: z.infer<typeof cambioRol>, ip?: string) {
    const destino = normalizarDestino(d.destino);
    if (!destino) throw new BadRequestException({ error: 'destino_invalido' });
    const columna = destino.canal === 'sms' ? 'telefono' : 'email';
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      // Un cambio de roles a la vez: así «siempre queda un administrador» no se salta en paralelo.
      await cliente.query('SELECT pg_advisory_xact_lock(724118)');
      let u = (
        await cliente.query<{ id: string; roles: string[] }>(
          `SELECT id, roles FROM usuario WHERE ${columna} = $1 FOR UPDATE`,
          [destino.destino],
        )
      ).rows[0];
      if (!u) {
        if (d.accion === 'quitar') throw new NotFoundException({ error: 'usuario_no_encontrado' });
        u = (
          await cliente.query<{ id: string; roles: string[] }>(
            `INSERT INTO usuario (roles, ${columna}) VALUES ('{}', $1) RETURNING id, roles`,
            [destino.destino],
          )
        ).rows[0]!;
      }
      const tiene = u.roles.includes(d.rol);
      if (d.accion === 'quitar' && d.rol === 'administrador') {
        if (u.id === yo.usuarioId) throw new ConflictException({ error: 'no_puedes_quitarte_administrador' });
        const n = await cliente.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM usuario WHERE 'administrador' = ANY (roles) AND estado = 'activo'`,
        );
        if (tiene && n.rows[0]!.n <= 1) throw new ConflictException({ error: 'ultimo_administrador' });
      }
      const nuevos = d.accion === 'dar' ? (tiene ? u.roles : [...u.roles, d.rol]) : u.roles.filter((r) => r !== d.rol);
      if (nuevos.length !== u.roles.length) {
        await cliente.query('UPDATE usuario SET roles = $2, actualizado_en = now() WHERE id = $1', [u.id, nuevos]);
        // Quitar un rol cierra sus sesiones: los permisos viejos no sobreviven en un token renovable.
        if (d.accion === 'quitar')
          await cliente.query(
            'UPDATE sesion_renovacion SET revocado_en = now() WHERE usuario_id = $1 AND revocado_en IS NULL',
            [u.id],
          );
        await this.auditar(cliente, yo, d.accion === 'dar' ? 'dar_rol' : 'quitar_rol', u.id, u.roles, nuevos, ip);
      }
      await cliente.query('COMMIT');
      return { id: u.id, roles: nuevos };
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  private async auditar(
    c: PoolClient,
    yo: Identidad,
    accion: string,
    usuarioId: string,
    antes: string[],
    despues: string[],
    ip?: string,
  ) {
    await c.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_anterior, valor_nuevo, ip)
       VALUES ($1, 'administrador', $2, 'usuario', $3, $4::jsonb, $5::jsonb, $6)`,
      [
        yo.usuarioId,
        accion,
        usuarioId,
        JSON.stringify({ roles: antes }),
        JSON.stringify({ roles: despues }),
        ip ?? null,
      ],
    );
  }
}
