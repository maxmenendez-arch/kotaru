import { ConflictException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { Almacen } from '../archivos/almacen';
import { type Cifrador, contextoCampo } from '../cripto/cifrado';
import { ALMACEN, CIFRADOR, PG_POOL } from '../db/tokens';
import { ContrasenaServicio, REGLAS_CONTRASENA } from './contrasena.servicio';
import { type Identidad, ROLES_PERSONAL } from './tokens';

/**
 * Baja voluntaria de la cuenta (ASVS 8.3.2, especificación «Protección de datos», A-11, D-79).
 * Alcance y plazos de conservación: pendiente de validación legal.
 *
 * Se confirma con la contraseña o con un código de un solo uso a un teléfono o email propio.
 * No se permite con turnos sin terminar, pagos pendientes, efectivo sin confirmar, créditos o
 * saldos por liquidar (409 con los motivos). El personal no se da de baja solo (403).
 *
 * Qué se borra o seudonimiza: teléfono, email y país de la cuenta; contraseña, doble factor,
 * dispositivos push, códigos y sesiones; los pacientes propios (nombre, año, salud, contacto,
 * consentimiento) y sus familiares invitados; el lugar de las solicitudes; la bitácora de sus
 * pacientes; el texto de sus mensajes del chat; sus comentarios de calificación; y, si es
 * prestador, nombre, ubicación, referencias, agenda y archivos de sus documentos.
 * Qué se conserva: los asientos contables, pagos, turnos y calificaciones (sin datos personales,
 * con referencias por identificador), la auditoría y el original de un mensaje oculto por
 * moderación (evidencia de una incidencia). La bitácora que un prestador escribió sobre pacientes
 * ajenos es del historial de ese paciente y no se toca con la baja del prestador.
 */

export const pedirBaja = z.union([
  z.object({ destino: z.string().trim().min(3).max(254), codigo: z.string().regex(/^\d{6}$/) }).strict(),
  z.object({ contrasena: z.string().min(1).max(REGLAS_CONTRASENA.maximo) }).strict(),
]);

export type MotivoBajaPendiente =
  'turnos_pendientes' | 'pagos_pendientes' | 'efectivo_pendiente' | 'creditos_pendientes' | 'saldo_pendiente';

const TURNO_ABIERTO = `('pendiente', 'asignado', 'confirmado', 'en_curso')`;
const PACIENTE_BORRADO = 'Paciente dado de baja';
const PRESTADOR_BORRADO = 'Prestador dado de baja';
const MENSAJE_BORRADO = '[mensaje borrado: la cuenta se dio de baja]';

type Db = Pool | PoolClient;

@Injectable()
export class BajaServicio {
  private readonly registro = new Logger('Baja');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
    @Inject(ALMACEN) private readonly almacen: Almacen,
    private readonly contrasena: ContrasenaServicio,
  ) {}

  /** Lo que impide la baja ahora mismo (vacío si se puede). */
  async pendientes(usuarioId: string, db: Db = this.pool): Promise<MotivoBajaPendiente[]> {
    const { rows } = await db.query<Record<MotivoBajaPendiente, boolean>>(
      `SELECT
         EXISTS (SELECT 1 FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
                  WHERE (s.cliente_id = $1 OR t.prestador_id = $1) AND t.estado IN ${TURNO_ABIERTO}) AS turnos_pendientes,
         EXISTS (SELECT 1 FROM pago WHERE cliente_id = $1 AND estado = 'pendiente') AS pagos_pendientes,
         EXISTS (SELECT 1 FROM cobro_efectivo e JOIN solicitud s ON s.id = e.solicitud_id
                  WHERE (e.prestador_id = $1 OR s.cliente_id = $1) AND e.estado IN ('marcado', 'disputado'))
           AS efectivo_pendiente,
         EXISTS (SELECT 1 FROM cliente WHERE usuario_id = $1 AND creditos_usd > 0) AS creditos_pendientes,
         (EXISTS (SELECT 1 FROM prestador WHERE usuario_id = $1 AND deuda_efectivo_usd <> 0)
          OR EXISTS (SELECT 1 FROM movimiento_contable m JOIN cuenta c ON c.id = m.cuenta_id
                      WHERE c.titular_id = $1 GROUP BY c.id HAVING sum(m.importe_centavos) <> 0)) AS saldo_pendiente`,
      [usuarioId],
    );
    const f = rows[0]!;
    return (Object.keys(f) as MotivoBajaPendiente[]).filter((k) => f[k]);
  }

  private async comprobarCredencial(yo: Identidad, d: z.infer<typeof pedirBaja>): Promise<void> {
    if ('codigo' in d) {
      await this.contrasena.comprobarCodigoPropio(yo, d.destino, d.codigo);
      return;
    }
    const { rows } = await this.pool.query<{ hash: string }>(
      'SELECT hash FROM usuario_contrasena WHERE usuario_id = $1',
      [yo.usuarioId],
    );
    const correcta = rows[0] ? await verify(rows[0].hash, d.contrasena).catch(() => false) : false;
    if (!correcta) throw new ForbiddenException({ error: 'confirmacion_invalida' });
  }

  async darDeBaja(yo: Identidad, d: z.infer<typeof pedirBaja>, ip?: string) {
    const u = yo.usuarioId;
    if (yo.roles.some((r) => ROLES_PERSONAL.includes(r)))
      throw new ForbiddenException({ error: 'personal_no_se_da_de_baja' });
    // Primero lo que impide la baja: así no se gasta el código si no se puede.
    const antes = await this.pendientes(u);
    if (antes.length) throw new ConflictException({ error: 'baja_no_permitida', motivos: antes });
    await this.comprobarCredencial(yo, d);

    const rutas: string[] = [];
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query<{ telefono: string | null; email: string | null; estado: string }>(
        'SELECT telefono, email, estado FROM usuario WHERE id = $1 FOR UPDATE',
        [u],
      );
      const cuenta = rows[0];
      if (!cuenta || cuenta.estado === 'baja') throw new ConflictException({ error: 'cuenta_ya_de_baja' });
      const ahora = await this.pendientes(u, c);
      if (ahora.length) throw new ConflictException({ error: 'baja_no_permitida', motivos: ahora });
      await this.borrarDatos(c, u, cuenta, rutas);
      await c.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, ip)
         VALUES ($1::uuid, $2, 'baja_cuenta', 'usuario', $1::text, $3)`,
        [u, yo.roles.join(','), ip ?? null],
      );
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
    // Los archivos de los documentos, después de confirmar: si uno falla, la fila ya no lo apunta.
    for (const ruta of rutas) {
      try {
        this.almacen.borrar(ruta);
      } catch {
        this.registro.warn('no se pudo borrar un archivo de documento tras una baja');
      }
    }
    return { baja: true };
  }

  private async borrarDatos(
    c: PoolClient,
    u: string,
    cuenta: { telefono: string | null; email: string | null },
    rutas: string[],
  ): Promise<void> {
    const cifrarJson = (v: unknown, ...ctx: [string, string, string]) =>
      this.cifrador.cifrarJson(v, contextoCampo(...ctx));

    // Acceso: sin contacto, sin credenciales, sin sesiones ni dispositivos.
    await c.query(
      `UPDATE usuario SET estado = 'baja', telefono = NULL, email = NULL, pais = NULL, baja_en = now(),
              actualizado_en = now() WHERE id = $1`,
      [u],
    );
    await c.query('DELETE FROM usuario_contrasena WHERE usuario_id = $1', [u]);
    await c.query('DELETE FROM codigo_recuperacion WHERE usuario_id = $1', [u]);
    await c.query('DELETE FROM usuario_totp WHERE usuario_id = $1', [u]);
    await c.query('DELETE FROM dispositivo_push WHERE usuario_id = $1', [u]);
    await c.query(
      `UPDATE sesion_renovacion SET revocado_en = now(), motivo_revocacion = 'baja'
        WHERE usuario_id = $1 AND revocado_en IS NULL`,
      [u],
    );
    const destinos = [cuenta.telefono, cuenta.email].filter((x): x is string => !!x);
    if (destinos.length) await c.query('DELETE FROM codigo_acceso WHERE destino = ANY($1::text[])', [destinos]);
    await c.query(`UPDATE notificacion SET estado = 'sin_destino' WHERE usuario_id = $1 AND estado = 'pendiente'`, [u]);

    // Como cliente: pacientes, familiares, solicitudes y bitácora de sus pacientes.
    await c.query(`UPDATE cliente SET prestadores_bloqueados = '{}' WHERE usuario_id = $1`, [u]);
    const pacientes = await c.query<{ id: string }>('SELECT id FROM paciente WHERE cliente_id = $1', [u]);
    for (const { id } of pacientes.rows) {
      await c.query(
        `UPDATE paciente SET nombre = $2, anio_nacimiento = NULL, salud_cifrada = $3, contacto_cifrado = NULL,
                consentimiento = NULL, archivado_en = coalesce(archivado_en, now()), actualizado_en = now()
          WHERE id = $1`,
        [id, PACIENTE_BORRADO, cifrarJson({}, 'paciente', id, 'salud')],
      );
    }
    const idsPacientes = pacientes.rows.map((p) => p.id);
    await c.query(
      `UPDATE familiar_observador SET estado = 'revocado', destino = 'baja:' || id::text
        WHERE paciente_id = ANY($1::uuid[]) OR usuario_id = $2`,
      [idsPacientes, u],
    );
    const solicitudes = await c.query<{ id: string }>('SELECT id FROM solicitud WHERE cliente_id = $1', [u]);
    for (const { id } of solicitudes.rows) {
      await c.query('UPDATE solicitud SET lugar_cifrado = $2, actualizado_en = now() WHERE id = $1', [
        id,
        cifrarJson({}, 'solicitud', id, 'lugar'),
      ]);
    }
    const bitacora = await c.query<{ id: string }>(
      'SELECT id FROM bitacora_entrada WHERE paciente_id = ANY($1::uuid[])',
      [idsPacientes],
    );
    for (const { id } of bitacora.rows) {
      await c.query('UPDATE bitacora_entrada SET datos_cifrados = $2 WHERE id = $1', [
        id,
        cifrarJson({ borrado: true }, 'bitacora', id, 'datos'),
      ]);
    }

    // Lo que escribió: mensajes del chat (el original oculto se conserva como evidencia) y comentarios.
    const mensajes = await c.query<{ id: string }>('SELECT id FROM chat_mensaje WHERE autor_id = $1', [u]);
    for (const { id } of mensajes.rows) {
      await c.query('UPDATE chat_mensaje SET texto_cifrado = $2 WHERE id = $1', [
        id,
        this.cifrador.cifrar(MENSAJE_BORRADO, contextoCampo('chat', id, 'texto')),
      ]);
    }
    await c.query('UPDATE calificacion SET comentario_cifrado = NULL WHERE autor_id = $1', [u]);

    // Como prestador: ficha, agenda y archivos de documentos.
    await c.query(
      `UPDATE prestador SET estado = 'baja', motivo_estado = 'baja_voluntaria', nombre = $2, municipios = '{}',
              lat = NULL, lon = NULL, distancia_maxima_km = NULL, referencias_cifradas = NULL
        WHERE usuario_id = $1`,
      [u, PRESTADOR_BORRADO],
    );
    await c.query('DELETE FROM disponibilidad_regla WHERE prestador_id = $1', [u]);
    await c.query('DELETE FROM disponibilidad_excepcion WHERE prestador_id = $1', [u]);
    const docs = await c.query<{ archivo_ruta: string }>(
      `UPDATE documento_verificacion d SET archivo_ruta = NULL, borrado_en = now()
         FROM documento_verificacion antes
        WHERE d.id = antes.id AND d.prestador_id = $1 AND antes.archivo_ruta IS NOT NULL
        RETURNING antes.archivo_ruta`,
      [u],
    );
    rutas.push(...docs.rows.map((r) => r.archivo_ruta));
  }
}
