import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CONDICIONES_MEDICAS } from '@e24/config';
import { telefono } from '@e24/esquemas';
import type { Pool } from 'pg';
import { z } from 'zod';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import { normalizarDestino } from '../identidad/identidad.servicio';
import type { Identidad } from '../identidad/tokens';

const corto = (max: number) => z.string().trim().min(1).max(max);

/** Datos de salud: todo va cifrado en un solo bloque (contexto paciente:<id>:salud). */
export const datosSalud = z.object({
  movilidad: z.enum(['autonomo', 'con_ayuda', 'silla_de_ruedas', 'encamado']),
  pesoAproximadoKg: z.number().min(1).max(300).optional(),
  estadoGeneral: corto(500).optional(),
  alergias: corto(500).optional(),
  /** Condiciones médicas que marca la familia (D-116); la plataforma no diagnostica. */
  condiciones: z
    .array(z.enum(CONDICIONES_MEDICAS))
    .max(CONDICIONES_MEDICAS.length)
    .refine((l) => new Set(l).size === l.length, { message: 'Condiciones repetidas' })
    .optional(),
  otrasCondiciones: corto(500).optional(),
  /** Medicación en texto libre: la plataforma no prescribe ni da consejo médico. */
  medicacion: corto(1000).optional(),
  notas: corto(1000).optional(),
});

export const datosPaciente = z.object({
  nombre: z.string().trim().min(2).max(120),
  anioNacimiento: z.number().int().min(1900).max(2100).optional(),
  sexo: z.enum(['mujer', 'hombre', 'otro']),
  salud: datosSalud,
  contactoEmergencia: z.object({ nombre: corto(120), telefono, parentesco: corto(60).optional() }).optional(),
  consentimiento: z.object({ otorgadoPor: corto(120), parentesco: corto(60) }).optional(),
});
export type DatosPaciente = z.infer<typeof datosPaciente>;

interface FilaPaciente {
  id: string;
  cliente_id: string;
  nombre: string;
  anio_nacimiento: number | null;
  sexo: string;
  salud_cifrada: string;
  contacto_cifrado: string | null;
  consentimiento: unknown;
}

const PERSONAL_CON_ACCESO = ['coordinador', 'soporte', 'administrador'] as const;

/**
 * Pacientes de un cliente pagador, sus datos de salud cifrados y su familia observadora.
 * Quién ve los datos de salud (acceso por relación):
 * - el cliente dueño del paciente;
 * - coordinación, soporte y administración, por necesidad operativa;
 * - un prestador, solo mientras tenga un turno asignado con ese paciente (F1-11);
 * - los familiares observadores NO: ven bitácora y avisos, no la ficha de salud.
 * Cada lectura de datos de salud queda en la auditoría.
 */
@Injectable()
export class PacientesServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
  ) {}

  async crear(yo: Identidad, datos: DatosPaciente) {
    await this.pool.query('INSERT INTO cliente (usuario_id) VALUES ($1) ON CONFLICT DO NOTHING', [yo.usuarioId]);
    const { rows } = await this.pool.query<{ id: string }>('SELECT gen_random_uuid() AS id');
    const id = rows[0]!.id;
    await this.pool.query(
      `INSERT INTO paciente (id, cliente_id, nombre, anio_nacimiento, sexo, salud_cifrada, contacto_cifrado, consentimiento)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        yo.usuarioId,
        datos.nombre,
        datos.anioNacimiento ?? null,
        datos.sexo,
        ...this.cifrarSensibles(id, datos),
        this.consentimiento(datos),
      ],
    );
    return { id };
  }

  async actualizar(yo: Identidad, id: string, datos: DatosPaciente) {
    await this.exigirDueno(yo, id);
    await this.pool.query(
      `UPDATE paciente SET nombre = $2, anio_nacimiento = $3, sexo = $4, salud_cifrada = $5, contacto_cifrado = $6,
          consentimiento = coalesce($7, consentimiento), actualizado_en = now() WHERE id = $1`,
      [
        id,
        datos.nombre,
        datos.anioNacimiento ?? null,
        datos.sexo,
        ...this.cifrarSensibles(id, datos),
        this.consentimiento(datos),
      ],
    );
    return { id };
  }

  /** Lista del cliente: sin datos de salud (no hace falta descifrar para ver los nombres). */
  async listar(yo: Identidad) {
    const { rows } = await this.pool.query(
      `SELECT id, nombre, anio_nacimiento AS "anioNacimiento", sexo FROM paciente
        WHERE cliente_id = $1 AND archivado_en IS NULL ORDER BY creado_en`,
      [yo.usuarioId],
    );
    return rows;
  }

  /** Ficha completa con datos de salud: solo para quien tiene relación, y siempre auditada. */
  async ficha(yo: Identidad, id: string, ip?: string) {
    const p = await this.fila(id);
    const esDueno = p.cliente_id === yo.usuarioId;
    const esPersonal = yo.roles.some((r) => (PERSONAL_CON_ACCESO as readonly string[]).includes(r));
    const esPrestadorConTurno =
      yo.roles.includes('prestador') && (await this.prestadorTieneTurnoActivo(yo.usuarioId, id));
    if (!esDueno && !esPersonal && !esPrestadorConTurno) {
      // A quien no tiene relación ni siquiera se le confirma que el paciente existe.
      throw new NotFoundException({ error: 'paciente_no_encontrado' });
    }
    await this.pool.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, ip)
       VALUES ($1, $2, 'ver_datos_salud', 'paciente', $3, $4)`,
      [yo.usuarioId, esDueno ? 'cliente' : esPrestadorConTurno ? 'prestador' : yo.roles.join(','), id, ip ?? null],
    );
    return {
      id: p.id,
      nombre: p.nombre,
      anioNacimiento: p.anio_nacimiento,
      sexo: p.sexo,
      salud: this.cifrador.descifrarJson(p.salud_cifrada, contextoCampo('paciente', id, 'salud')),
      contactoEmergencia: p.contacto_cifrado
        ? this.cifrador.descifrarJson(p.contacto_cifrado, contextoCampo('paciente', id, 'contacto'))
        : null,
      consentimiento: p.consentimiento,
    };
  }

  /** Invita a un familiar (por teléfono o email) a ver la bitácora y los avisos de este paciente. */
  async invitarFamiliar(yo: Identidad, pacienteId: string, destinoEntrada: string) {
    await this.exigirDueno(yo, pacienteId);
    const d = normalizarDestino(destinoEntrada);
    if (!d) throw new ForbiddenException({ error: 'destino_invalido' });
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO familiar_observador (paciente_id, destino, invitado_por) VALUES ($1, $2, $3)
       ON CONFLICT (paciente_id, destino) DO UPDATE SET estado = 'invitado', invitado_por = $3 RETURNING id`,
      [pacienteId, d.destino, yo.usuarioId],
    );
    return { id: rows[0]!.id, estado: 'invitado' };
  }

  /** Invitaciones pendientes para el teléfono o email de quien llama. */
  async misInvitaciones(yo: Identidad) {
    const { rows } = await this.pool.query(
      `SELECT f.id, p.nombre AS paciente FROM familiar_observador f
         JOIN paciente p ON p.id = f.paciente_id
         JOIN usuario u ON u.id = $1
        WHERE f.estado = 'invitado' AND (f.destino = u.telefono OR f.destino = u.email)`,
      [yo.usuarioId],
    );
    return rows;
  }

  async aceptarInvitacion(yo: Identidad, invitacionId: string) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rowCount } = await cliente.query(
        `UPDATE familiar_observador f SET estado = 'activo', usuario_id = $1, aceptado_en = now()
           FROM usuario u WHERE f.id = $2 AND u.id = $1 AND f.estado = 'invitado'
            AND (f.destino = u.telefono OR f.destino = u.email)`,
        [yo.usuarioId, invitacionId],
      );
      if (!rowCount) throw new NotFoundException({ error: 'invitacion_no_encontrada' });
      await cliente.query(
        `UPDATE usuario SET roles = array_append(roles, 'observador'), actualizado_en = now()
          WHERE id = $1 AND NOT ('observador' = ANY (roles))`,
        [yo.usuarioId],
      );
      await cliente.query('COMMIT');
      return { estado: 'activo' };
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }

  /** Relación prestador-paciente: un turno asignado, confirmado o en curso que aún no terminó. */
  protected async prestadorTieneTurnoActivo(prestadorId: string, pacienteId: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
        WHERE t.prestador_id = $1 AND s.paciente_id = $2 AND t.estado IN ('asignado', 'confirmado', 'en_curso') AND t.fin > now()
        LIMIT 1`,
      [prestadorId, pacienteId],
    );
    return rows.length > 0;
  }

  private cifrarSensibles(id: string, d: DatosPaciente): [string, string | null] {
    return [
      this.cifrador.cifrarJson(d.salud, contextoCampo('paciente', id, 'salud')),
      d.contactoEmergencia
        ? this.cifrador.cifrarJson(d.contactoEmergencia, contextoCampo('paciente', id, 'contacto'))
        : null,
    ];
  }

  private consentimiento(d: DatosPaciente): string | null {
    return d.consentimiento ? JSON.stringify({ ...d.consentimiento, fecha: new Date().toISOString() }) : null;
  }

  private async fila(id: string): Promise<FilaPaciente> {
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'paciente_no_encontrado' });
    const { rows } = await this.pool.query<FilaPaciente>(
      `SELECT id, cliente_id, nombre, anio_nacimiento, sexo, salud_cifrada, contacto_cifrado, consentimiento
         FROM paciente WHERE id = $1 AND archivado_en IS NULL`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException({ error: 'paciente_no_encontrado' });
    return rows[0];
  }

  private async exigirDueno(yo: Identidad, id: string): Promise<void> {
    const p = await this.fila(id);
    if (p.cliente_id !== yo.usuarioId) throw new NotFoundException({ error: 'paciente_no_encontrado' });
  }
}
