import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { AsignacionServicio } from '../asignacion/asignacion.servicio';
import { ContabilidadServicio } from '../contabilidad/contabilidad.servicio';
import type { Entorno } from '../config/entorno';
import { ENTORNO, PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';
import { SolicitudesServicio } from '../solicitudes/solicitudes.servicio';
import { type NotificacionPago, PasarelaNoDisponible, PROVEEDOR_PAGO, type ProveedorPago } from './proveedor';

interface Pago {
  id: string;
  solicitud_id: string;
  cliente_id: string;
  proveedor: string;
  id_externo: string | null;
  importe_centavos: number;
  estado: string;
  clave_idempotencia: string;
  url_pago: string | null;
  expira_en: Date | null;
  tipo: 'servicio' | 'propina';
  turno_id: string | null;
}

/** Propina (D-57): importes en centavos de USD, plazo tras el check-out e importes que ofrece la web. */
export const PROPINA = { minimo: 100, maximo: 5000, dias: 7, sugeridos: [200, 500, 1000] } as const;

export type ResultadoAplicar =
  'cobrado' | 'fallido' | 'sin_cambios' | 'importe_no_coincide' | 'duplicado' | 'desconocido';

/**
 * Pagos con tarjeta. Reglas de la especificación:
 * - El pago se da por bueno SOLO con confirmación del servidor de la pasarela (notificación
 *   firmada o consulta de estado), nunca por la redirección del navegador.
 * - Clave de idempotencia por operación: reintentar «pagar» no crea otro cobro.
 * - Repetir una notificación no duplica nada; un segundo cobro de la misma solicitud queda
 *   «duplicado» para reembolsarlo.
 */
@Injectable()
export class PagosServicio {
  private readonly log = new Logger('Pagos');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(PROVEEDOR_PAGO) private readonly proveedor: ProveedorPago,
    private readonly solicitudes: SolicitudesServicio,
    private readonly asignacion: AsignacionServicio,
    private readonly contabilidad: ContabilidadServicio,
  ) {}

  private get urlPublica() {
    return this.entorno.E24_URL_PUBLICA;
  }

  /** Crea (o devuelve, si ya existe y sigue vigente) el enlace de pago de una solicitud del cliente. */
  async iniciar(yo: Identidad, solicitudId: string) {
    if (!z.uuid().safeParse(solicitudId).success) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
    const c = await this.pool.connect();
    let pago: Pago;
    try {
      await c.query('BEGIN');
      const s = (
        await c.query<{ estado: string; forma_pago: string; precio_centavos: number; servicio: string }>(
          `SELECT estado, forma_pago, precio_centavos, servicio FROM solicitud WHERE id = $1 AND cliente_id = $2 FOR UPDATE`,
          [solicitudId, yo.usuarioId],
        )
      ).rows[0];
      if (!s) throw new NotFoundException({ error: 'solicitud_no_encontrada' });
      if (s.forma_pago !== 'tarjeta') throw new UnprocessableEntityException({ error: 'no_es_pago_con_tarjeta' });
      const cobrado = await c.query(
        `SELECT 1 FROM pago WHERE solicitud_id = $1 AND tipo = 'servicio' AND estado = 'cobrado'`,
        [solicitudId],
      );
      if (cobrado.rows[0]) throw new ConflictException({ error: 'ya_pagado' });
      if (s.estado !== 'pendiente_pago') throw new ConflictException({ error: 'solicitud_no_pendiente_de_pago' });
      const vigente = await c.query<Pago>(
        `SELECT * FROM pago WHERE solicitud_id = $1 AND tipo = 'servicio' AND estado = 'pendiente'
            AND (expira_en IS NULL OR expira_en > now())
          ORDER BY creado_en DESC LIMIT 1`,
        [solicitudId],
      );
      if (vigente.rows[0]) pago = vigente.rows[0];
      else {
        // Los pendientes caducados se cierran; el intento nuevo lleva su propia clave.
        await c.query(
          `UPDATE pago SET estado = 'expirado', actualizado_en = now()
            WHERE solicitud_id = $1 AND tipo = 'servicio' AND estado = 'pendiente'`,
          [solicitudId],
        );
        const n = (
          await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pago WHERE solicitud_id = $1 AND tipo = 'servicio'`,
            [solicitudId],
          )
        ).rows[0]!.n;
        pago = (
          await c.query<Pago>(
            `INSERT INTO pago (solicitud_id, cliente_id, proveedor, importe_centavos, clave_idempotencia)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [solicitudId, yo.usuarioId, this.proveedor.nombre, s.precio_centavos, `cobro:${solicitudId}:${n + 1}`],
          )
        ).rows[0]!;
      }
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    pago = await this.enlazar(pago, `enfermera24 · solicitud ${solicitudId.slice(0, 8)}`);
    return {
      pagoId: pago.id,
      estado: pago.estado,
      url: pago.url_pago,
      expiraEn: pago.expira_en,
      importeCentavos: pago.importe_centavos,
    };
  }

  /** Pide el enlace a la pasarela si aún no lo tiene. Fuera de la transacción: si falla, el reintento usa la MISMA clave. */
  private async enlazar(pago: Pago, descripcion: string): Promise<Pago> {
    if (pago.url_pago) return pago;
    const enlace = await this.proveedor.crearEnlace({
      referencia: pago.id,
      importeCentavos: pago.importe_centavos,
      moneda: 'USD',
      descripcion,
      urlRetorno: `${this.urlPublica}/app/pago/${pago.id}`,
      urlNotificacion: `${this.urlPublica}/api/v1/pagos/notificacion/${this.proveedor.nombre}`,
      claveIdempotencia: pago.clave_idempotencia,
    });
    return (
      await this.pool.query<Pago>(
        `UPDATE pago SET id_externo = $2, url_pago = $3, expira_en = $4, actualizado_en = now() WHERE id = $1 RETURNING *`,
        [pago.id, enlace.idExterno, enlace.url, enlace.expiraEn],
      )
    ).rows[0]!;
  }

  /** Turno de la clienta para la propina (404 si no es suyo). */
  private async turnoPropina(db: Pool | PoolClient, yo: Identidad, turnoId: string, bloquear = false) {
    if (!z.uuid().safeParse(turnoId).success) throw new NotFoundException({ error: 'turno_no_encontrado' });
    const t = (
      await db.query<{
        solicitud_id: string;
        estado: string;
        prestador_id: string | null;
        checkout_en: Date | null;
      }>(
        `SELECT t.solicitud_id, t.estado, t.prestador_id, t.checkout_en
           FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
          WHERE t.id = $1 AND s.cliente_id = $2${bloquear ? ' FOR UPDATE OF t' : ''}`,
        [turnoId, yo.usuarioId],
      )
    ).rows[0];
    if (!t) throw new NotFoundException({ error: 'turno_no_encontrado' });
    return t;
  }

  /**
   * Propina de la clienta al prestador de un turno completado (D-57): pago aparte con la
   * pasarela, hasta `PROPINA.dias` días después del check-out, una cobrada por turno. Íntegra
   * al prestador cuando la pasarela la confirma.
   */
  async propina(yo: Identidad, turnoId: string, importeCentavos: unknown, ahora = Date.now()) {
    const importe = z.number().int().min(PROPINA.minimo).max(PROPINA.maximo).safeParse(importeCentavos);
    if (!importe.success) throw new UnprocessableEntityException({ error: 'propina_importe_invalido' });
    const c = await this.pool.connect();
    let pago: Pago;
    try {
      await c.query('BEGIN');
      const t = await this.turnoPropina(c, yo, turnoId, true);
      if (t.estado !== 'completado' || !t.prestador_id) throw new ConflictException({ error: 'turno_no_completado' });
      if (!t.checkout_en || ahora > t.checkout_en.getTime() + PROPINA.dias * 24 * 3600_000)
        throw new ConflictException({ error: 'propina_fuera_de_plazo' });
      const cobrada = await c.query(
        `SELECT 1 FROM pago WHERE turno_id = $1 AND tipo = 'propina' AND estado = 'cobrado'`,
        [turnoId],
      );
      if (cobrada.rows[0]) throw new ConflictException({ error: 'propina_ya_dada' });
      const vigente = (
        await c.query<Pago>(
          `SELECT * FROM pago WHERE turno_id = $1 AND tipo = 'propina' AND estado = 'pendiente'
              AND importe_centavos = $2 AND (expira_en IS NULL OR expira_en > now())
            ORDER BY creado_en DESC LIMIT 1`,
          [turnoId, importe.data],
        )
      ).rows[0];
      if (vigente) pago = vigente;
      else {
        // Otro importe o caducado: el intento anterior se cierra y el nuevo lleva su propia clave.
        await c.query(
          `UPDATE pago SET estado = 'expirado', actualizado_en = now()
            WHERE turno_id = $1 AND tipo = 'propina' AND estado = 'pendiente'`,
          [turnoId],
        );
        const n = (
          await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM pago WHERE turno_id = $1 AND tipo = 'propina'`, [
            turnoId,
          ])
        ).rows[0]!.n;
        pago = (
          await c.query<Pago>(
            `INSERT INTO pago (solicitud_id, cliente_id, proveedor, importe_centavos, clave_idempotencia, tipo, turno_id)
             VALUES ($1, $2, $3, $4, $5, 'propina', $6) RETURNING *`,
            [t.solicitud_id, yo.usuarioId, this.proveedor.nombre, importe.data, `propina:${turnoId}:${n + 1}`, turnoId],
          )
        ).rows[0]!;
      }
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    pago = await this.enlazar(pago, `enfermera24 · propina turno ${turnoId.slice(0, 8)}`);
    return {
      pagoId: pago.id,
      estado: pago.estado,
      url: pago.url_pago,
      expiraEn: pago.expira_en,
      importeCentavos: pago.importe_centavos,
    };
  }

  /** Lo que la web necesita para ofrecer la propina: la ya cobrada (si hay), si aún se puede y los importes. */
  async verPropina(yo: Identidad, turnoId: string, ahora = Date.now()) {
    const t = await this.turnoPropina(this.pool, yo, turnoId);
    const cobrada = (
      await this.pool.query<{ importe_centavos: number; cobrado_en: Date }>(
        `SELECT importe_centavos, cobrado_en FROM pago WHERE turno_id = $1 AND tipo = 'propina' AND estado = 'cobrado'`,
        [turnoId],
      )
    ).rows[0];
    const hasta = t.checkout_en ? new Date(t.checkout_en.getTime() + PROPINA.dias * 24 * 3600_000) : null;
    return {
      propina: cobrada ? { importeCentavos: cobrada.importe_centavos, cobradaEn: cobrada.cobrado_en } : null,
      sePuede: !cobrada && t.estado === 'completado' && !!t.prestador_id && !!hasta && ahora <= hasta.getTime(),
      hasta,
      minimoCentavos: PROPINA.minimo,
      maximoCentavos: PROPINA.maximo,
      sugeridosCentavos: [...PROPINA.sugeridos],
    };
  }

  /**
   * Estado del pago para la pantalla de vuelta. Los parámetros de la redirección se ignoran: si
   * sigue pendiente se pregunta a la pasarela (servidor a servidor).
   */
  async estado(yo: Identidad, pagoId: string) {
    if (!z.uuid().safeParse(pagoId).success) throw new NotFoundException({ error: 'pago_no_encontrado' });
    const pago = (
      await this.pool.query<Pago>('SELECT * FROM pago WHERE id = $1 AND cliente_id = $2', [pagoId, yo.usuarioId])
    ).rows[0];
    if (!pago) throw new NotFoundException({ error: 'pago_no_encontrado' });
    if (pago.estado === 'pendiente' && pago.id_externo) {
      const externo = await this.proveedor.consultarEstado(pago.id_externo).catch(() => null);
      if (externo && externo.estado !== 'pendiente') {
        await this.aplicar({
          idExterno: pago.id_externo,
          estado: externo.estado,
          importeCentavos: externo.importeCentavos,
        });
      }
    }
    const actual = (
      await this.pool.query<{ estado: string; tipo: string; turno_id: string | null }>(
        'SELECT estado, tipo, turno_id FROM pago WHERE id = $1',
        [pagoId],
      )
    ).rows[0]!;
    return {
      pagoId,
      estado: actual.estado,
      tipo: actual.tipo,
      turnoId: actual.turno_id,
      solicitudId: pago.solicitud_id,
    };
  }

  /** Notificación de la pasarela (webhook). Firma inválida → 401; repetida → se acepta sin efectos. */
  async recibirNotificacion(
    proveedor: string,
    cuerpo: unknown,
    cabeceras: Record<string, string | string[] | undefined>,
  ) {
    if (proveedor !== this.proveedor.nombre) throw new NotFoundException({ error: 'proveedor_desconocido' });
    let n: NotificacionPago | null;
    try {
      n = await this.proveedor.verificarNotificacion(cuerpo, cabeceras);
    } catch (error) {
      // Firma buena pero la pasarela aún no confirma (o no responde): 503 y la pasarela reintenta.
      if (error instanceof PasarelaNoDisponible) {
        this.log.warn(`Notificación de pago sin confirmar todavía (${proveedor}): ${error.message}`);
        throw new ServiceUnavailableException({ error: 'confirmacion_pendiente' });
      }
      throw error;
    }
    if (!n) {
      this.log.warn(`Notificación de pago con firma inválida (${proveedor})`);
      throw new UnauthorizedException({ error: 'firma_invalida' });
    }
    const resultado = await this.aplicarEnTransaccion(n, n);
    if (resultado === null) return { recibida: true, repetida: true };
    return { recibida: true, repetida: false, resultado };
  }

  /** Aplica una confirmación del servidor. Bloquea el pago: dos confirmaciones a la vez no cobran dos veces. */
  async aplicar(n: Pick<NotificacionPago, 'idExterno' | 'estado' | 'importeCentavos'>): Promise<ResultadoAplicar> {
    return (await this.aplicarEnTransaccion(n))!;
  }

  /**
   * Con `evento` (aviso de la pasarela), el aviso se registra en la misma transacción que su efecto (A-10,
   * D-77): si la aplicación falla a mitad (reinicio, corte de la base), no queda guardado y el reintento de
   * la pasarela se aplica; antes quedaba como recibido sin resultado y los reintentos se daban por repetidos.
   * Dos avisos iguales a la vez: el segundo espera al primero en el índice único y sale como repetido (`null`).
   */
  private async aplicarEnTransaccion(
    n: Pick<NotificacionPago, 'idExterno' | 'estado' | 'importeCentavos'>,
    evento?: NotificacionPago,
  ): Promise<ResultadoAplicar | null> {
    const c = await this.pool.connect();
    let solicitudBuscando: string | null = null;
    let resultado: ResultadoAplicar;
    try {
      await c.query('BEGIN');
      let avisoId: string | undefined;
      if (evento) {
        const nueva = await c.query<{ id: string }>(
          `INSERT INTO notificacion_pago (proveedor, id_evento, cuerpo, firma_valida) VALUES ($1, $2, $3, true)
           ON CONFLICT (proveedor, id_evento) DO NOTHING RETURNING id`,
          [this.proveedor.nombre, evento.idEvento, JSON.stringify(evento)],
        );
        avisoId = nueva.rows[0]?.id;
        if (!avisoId) {
          await c.query('ROLLBACK');
          return null;
        }
      }
      const pago = (
        await c.query<Pago>('SELECT * FROM pago WHERE proveedor = $1 AND id_externo = $2 FOR UPDATE', [
          this.proveedor.nombre,
          n.idExterno,
        ])
      ).rows[0];
      resultado = await this.aplicarEn(c, pago, n);
      // El dinero entró en la pasarela (también en un cobro duplicado, que se debe al cliente).
      if (resultado === 'cobrado' && pago!.tipo === 'propina') {
        // Íntegra al prestador (D-30, D-57): el asiento de propina es también el del dinero que entra.
        const prestadorId = (
          await c.query<{ prestador_id: string }>('SELECT prestador_id FROM turno WHERE id = $1', [pago!.turno_id])
        ).rows[0]!.prestador_id;
        await this.contabilidad.propina({ referencia: pago!.id, prestadorId, importe: pago!.importe_centavos }, c);
      } else if (resultado === 'cobrado' || resultado === 'duplicado')
        await this.contabilidad.cobro({ pagoId: pago!.id, importe: pago!.importe_centavos }, c);
      if (resultado === 'cobrado' && pago!.tipo === 'servicio')
        solicitudBuscando = await this.avanzarSolicitud(c, pago!.solicitud_id);
      if (avisoId)
        await c.query('UPDATE notificacion_pago SET resultado = $2, pago_id = $3 WHERE id = $1', [
          avisoId,
          resultado,
          pago?.id ?? null,
        ]);
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
    if (solicitudBuscando)
      await this.asignacion.ofrecerPendientes(Date.now(), solicitudBuscando).catch(() => undefined);
    return resultado;
  }

  private async aplicarEn(
    c: PoolClient,
    pago: Pago | undefined,
    n: Pick<NotificacionPago, 'estado' | 'importeCentavos'>,
  ) {
    if (!pago) return 'desconocido' as const;
    if (pago.estado !== 'pendiente' && pago.estado !== 'expirado') return 'sin_cambios' as const;
    if (n.estado === 'pendiente') return 'sin_cambios' as const;
    if (n.estado === 'fallido') {
      await c.query(`UPDATE pago SET estado = 'fallido', actualizado_en = now() WHERE id = $1`, [pago.id]);
      return 'fallido' as const;
    }
    if (n.importeCentavos !== pago.importe_centavos) {
      this.log.error(`Importe distinto en el pago ${pago.id}: ${n.importeCentavos} ≠ ${pago.importe_centavos}`);
      await c.query(`UPDATE pago SET motivo = 'importe_no_coincide', actualizado_en = now() WHERE id = $1`, [pago.id]);
      return 'importe_no_coincide' as const;
    }
    const otro =
      pago.tipo === 'propina'
        ? await c.query(
            `SELECT 1 FROM pago WHERE turno_id = $1 AND tipo = 'propina' AND estado = 'cobrado' AND id <> $2`,
            [pago.turno_id, pago.id],
          )
        : await c.query(
            `SELECT 1 FROM pago WHERE solicitud_id = $1 AND tipo = 'servicio' AND estado = 'cobrado' AND id <> $2`,
            [pago.solicitud_id, pago.id],
          );
    if (otro.rows[0]) {
      const motivo =
        pago.tipo === 'propina'
          ? 'segunda propina del mismo turno: reembolsar'
          : 'segundo cobro de la misma solicitud: reembolsar';
      await c.query(`UPDATE pago SET estado = 'duplicado', motivo = $2, actualizado_en = now() WHERE id = $1`, [
        pago.id,
        motivo,
      ]);
      return 'duplicado' as const;
    }
    await c.query(`UPDATE pago SET estado = 'cobrado', cobrado_en = now(), actualizado_en = now() WHERE id = $1`, [
      pago.id,
    ]);
    return 'cobrado' as const;
  }

  /** Con el cobro confirmado, la solicitud pasa a buscar persona (si sigue esperando el pago). */
  private async avanzarSolicitud(c: PoolClient, solicitudId: string): Promise<string | null> {
    const s = (
      await c.query<{ estado: string }>('SELECT estado FROM solicitud WHERE id = $1 FOR UPDATE', [solicitudId])
    ).rows[0]!;
    if (s.estado !== 'pendiente_pago') {
      // Cancelada mientras pagaba, por ejemplo: el cobro queda para reembolso (F1-21).
      this.log.warn(`Cobro confirmado de la solicitud ${solicitudId} en estado ${s.estado}`);
      return null;
    }
    await this.solicitudes.transitar(c, solicitudId, 'buscando', 'sistema', null, 'pago confirmado por la pasarela');
    return solicitudId;
  }
}
