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
}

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
      const cobrado = await c.query(`SELECT 1 FROM pago WHERE solicitud_id = $1 AND estado = 'cobrado'`, [solicitudId]);
      if (cobrado.rows[0]) throw new ConflictException({ error: 'ya_pagado' });
      if (s.estado !== 'pendiente_pago') throw new ConflictException({ error: 'solicitud_no_pendiente_de_pago' });
      const vigente = await c.query<Pago>(
        `SELECT * FROM pago WHERE solicitud_id = $1 AND estado = 'pendiente' AND (expira_en IS NULL OR expira_en > now())
          ORDER BY creado_en DESC LIMIT 1`,
        [solicitudId],
      );
      if (vigente.rows[0]) pago = vigente.rows[0];
      else {
        // Los pendientes caducados se cierran; el intento nuevo lleva su propia clave.
        await c.query(
          `UPDATE pago SET estado = 'expirado', actualizado_en = now() WHERE solicitud_id = $1 AND estado = 'pendiente'`,
          [solicitudId],
        );
        const n = (
          await c.query<{ n: number }>('SELECT count(*)::int AS n FROM pago WHERE solicitud_id = $1', [solicitudId])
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
    if (!pago.url_pago) {
      // Fuera de la transacción: si la pasarela falla, el reintento usa la MISMA clave.
      const enlace = await this.proveedor.crearEnlace({
        referencia: pago.id,
        importeCentavos: pago.importe_centavos,
        moneda: 'USD',
        descripcion: `enfermera24 · solicitud ${solicitudId.slice(0, 8)}`,
        urlRetorno: `${this.urlPublica}/app/pago/${pago.id}`,
        urlNotificacion: `${this.urlPublica}/api/v1/pagos/notificacion/${this.proveedor.nombre}`,
        claveIdempotencia: pago.clave_idempotencia,
      });
      pago = (
        await this.pool.query<Pago>(
          `UPDATE pago SET id_externo = $2, url_pago = $3, expira_en = $4, actualizado_en = now() WHERE id = $1 RETURNING *`,
          [pago.id, enlace.idExterno, enlace.url, enlace.expiraEn],
        )
      ).rows[0]!;
    }
    return {
      pagoId: pago.id,
      estado: pago.estado,
      url: pago.url_pago,
      expiraEn: pago.expira_en,
      importeCentavos: pago.importe_centavos,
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
    const actual = (await this.pool.query<{ estado: string }>('SELECT estado FROM pago WHERE id = $1', [pagoId]))
      .rows[0]!;
    return { pagoId, estado: actual.estado };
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
    const nueva = await this.pool.query(
      `INSERT INTO notificacion_pago (proveedor, id_evento, cuerpo, firma_valida) VALUES ($1, $2, $3, true)
       ON CONFLICT (proveedor, id_evento) DO NOTHING RETURNING id`,
      [proveedor, n.idEvento, JSON.stringify(n)],
    );
    if (!nueva.rows[0]) return { recibida: true, repetida: true };
    const resultado = await this.aplicar(n);
    await this.pool.query(
      `UPDATE notificacion_pago SET resultado = $2, pago_id = (SELECT id FROM pago WHERE proveedor = $3 AND id_externo = $4)
        WHERE id = $1`,
      [nueva.rows[0].id, resultado, proveedor, n.idExterno],
    );
    return { recibida: true, repetida: false, resultado };
  }

  /** Aplica una confirmación del servidor. Bloquea el pago: dos confirmaciones a la vez no cobran dos veces. */
  async aplicar(n: Pick<NotificacionPago, 'idExterno' | 'estado' | 'importeCentavos'>): Promise<ResultadoAplicar> {
    const c = await this.pool.connect();
    let solicitudBuscando: string | null = null;
    let resultado: ResultadoAplicar;
    try {
      await c.query('BEGIN');
      const pago = (
        await c.query<Pago>('SELECT * FROM pago WHERE proveedor = $1 AND id_externo = $2 FOR UPDATE', [
          this.proveedor.nombre,
          n.idExterno,
        ])
      ).rows[0];
      resultado = await this.aplicarEn(c, pago, n);
      // El dinero entró en la pasarela (también en un cobro duplicado, que se debe al cliente).
      if (resultado === 'cobrado' || resultado === 'duplicado')
        await this.contabilidad.cobro({ pagoId: pago!.id, importe: pago!.importe_centavos }, c);
      if (resultado === 'cobrado') solicitudBuscando = await this.avanzarSolicitud(c, pago!.solicitud_id);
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
    const otro = await c.query(`SELECT 1 FROM pago WHERE solicitud_id = $1 AND estado = 'cobrado' AND id <> $2`, [
      pago.solicitud_id,
      pago.id,
    ]);
    if (otro.rows[0]) {
      await c.query(
        `UPDATE pago SET estado = 'duplicado', motivo = 'segundo cobro de la misma solicitud: reembolsar', actualizado_en = now() WHERE id = $1`,
        [pago.id],
      );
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
