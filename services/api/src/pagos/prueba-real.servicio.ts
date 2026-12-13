import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { Entorno } from '../config/entorno';
import { ENTORNO, PG_POOL } from '../db/tokens';
import type { Identidad } from '../identidad/tokens';
import { PasarelaNoDisponible } from './proveedor';
import { type ProveedorPagoTropiPay, camposDeImporte } from './tropipay';

/** La pasarela de la prueba de cobro real (null si la prueba está apagada). */
export const PROVEEDOR_PRUEBA_REAL = Symbol('PROVEEDOR_PRUEBA_REAL');

export const REGLAS_PRUEBA_REAL = { minimoCentavos: 100, maximoCentavos: 500, maximoPorDia: 3 } as const;

export const nuevaPrueba = z.object({
  importeUsd: z
    .number()
    .min(REGLAS_PRUEBA_REAL.minimoCentavos / 100)
    .max(REGLAS_PRUEBA_REAL.maximoCentavos / 100)
    .multipleOf(0.01),
});

export interface FilaPrueba {
  id: string;
  referencia: string;
  importeCentavos: number;
  estado: 'pendiente' | 'pagado';
  enlace: string | null;
  creadoEn: string;
  notificadoEn: string | null;
  pagadoEn: string | null;
  importeConfirmadoCentavos: number | null;
  detalle: Record<string, unknown>;
}

const COLUMNAS = `id, referencia, importe_centavos AS "importeCentavos", estado, enlace, creado_en AS "creadoEn",
  notificado_en AS "notificadoEn", pagado_en AS "pagadoEn", importe_confirmado_centavos AS "importeConfirmadoCentavos", detalle`;

const notificacionMinima = z.object({ data: z.looseObject({ reference: z.string().min(1).max(100) }) });

/**
 * Prueba de cobro real con TropiPay (D-113). Fuera de producción y solo para la administración:
 * un enlace de pago de 1 a 5 USD, al margen de las solicitudes y del libro contable, para
 * comprobar con dinero de verdad la conexión que solo se había probado con respuestas grabadas
 * (token, enlace, firma de la notificación, consulta de movimientos y si el importe es bruto o neto).
 * Guarda solo importes, monedas y estados; nunca datos de la tarjeta ni de quien paga.
 */
@Injectable()
export class PruebaPagoRealServicio {
  private readonly log = new Logger('PruebaPagoReal');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(PROVEEDOR_PRUEBA_REAL) private readonly proveedor: ProveedorPagoTropiPay | null,
  ) {}

  private pasarela(): ProveedorPagoTropiPay {
    if (!this.proveedor) throw new ForbiddenException({ error: 'prueba_real_no_disponible' });
    return this.proveedor;
  }

  async resumen() {
    const { rows } = await this.pool.query<FilaPrueba>(
      `SELECT ${COLUMNAS} FROM prueba_pago_real ORDER BY creado_en DESC LIMIT 10`,
    );
    return {
      disponible: this.proveedor !== null,
      entorno: this.proveedor ? this.entorno.E24_TROPIPAY_ENTORNO : null,
      minimoUsd: REGLAS_PRUEBA_REAL.minimoCentavos / 100,
      maximoUsd: REGLAS_PRUEBA_REAL.maximoCentavos / 100,
      maximoPorDia: REGLAS_PRUEBA_REAL.maximoPorDia,
      pruebas: rows,
    };
  }

  /** Crea el enlace de pago de la prueba. Queda en la auditoría. */
  async crear(yo: Identidad, d: z.infer<typeof nuevaPrueba>) {
    const pasarela = this.pasarela();
    const importeCentavos = Math.round(d.importeUsd * 100);
    const hoy = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM prueba_pago_real WHERE creado_en > now() - interval '24 hours'`,
    );
    if (hoy.rows[0]!.n >= REGLAS_PRUEBA_REAL.maximoPorDia)
      throw new ConflictException({ error: 'limite_pruebas', maximoPorDia: REGLAS_PRUEBA_REAL.maximoPorDia });
    const { rows } = await this.pool.query<{ id: string; referencia: string }>(
      `INSERT INTO prueba_pago_real (referencia, importe_centavos, creado_por)
       VALUES ('prueba-' || gen_random_uuid(), $1, $2) RETURNING id, referencia`,
      [importeCentavos, yo.usuarioId],
    );
    const { id, referencia } = rows[0]!;
    await this.pool.query(
      `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo)
       VALUES ($1, 'administrador', 'crear_prueba_pago_real', 'prueba_pago_real', $2, $3::jsonb)`,
      [yo.usuarioId, id, JSON.stringify({ importeCentavos, entorno: this.entorno.E24_TROPIPAY_ENTORNO })],
    );
    const publica = new URL(this.entorno.E24_URL_PUBLICA);
    try {
      const enlace = await pasarela.crearEnlace({
        referencia,
        importeCentavos,
        moneda: 'USD',
        descripcion: 'enfermera24 · prueba de cobro (no es un servicio)',
        urlRetorno: `${publica.protocol}//panel.${publica.host}/`,
        urlNotificacion: `${publica.origin}/api/v1/pagos/prueba-real/notificacion`,
        claveIdempotencia: id,
      });
      await this.pool.query('UPDATE prueba_pago_real SET enlace = $2 WHERE id = $1', [id, enlace.url]);
      this.log.log(`prueba de cobro real ${referencia}: enlace creado (${importeCentavos} centavos)`);
      return { id, referencia, url: enlace.url };
    } catch (error) {
      if (!(error instanceof PasarelaNoDisponible)) throw error;
      // El motivo es del tipo «TropiPay token: HTTP 401»: sin credenciales ni cuerpos de respuesta.
      await this.pool.query(
        `UPDATE prueba_pago_real SET detalle = detalle || jsonb_build_object('error', $2::text) WHERE id = $1`,
        [id, error.message],
      );
      this.log.warn(`prueba de cobro real ${referencia}: ${error.message}`);
      throw new ServiceUnavailableException({ error: 'pasarela_no_disponible', motivo: error.message });
    }
  }

  /** Notificación firmada de TropiPay para un enlace de prueba (servidor a servidor). */
  async notificacion(cuerpo: unknown) {
    const pasarela = this.pasarela();
    const minima = notificacionMinima.safeParse(cuerpo);
    if (!minima.success || !minima.data.data.reference.startsWith('prueba-'))
      throw new NotFoundException({ error: 'prueba_desconocida' });
    let n;
    try {
      n = await pasarela.verificarNotificacion(cuerpo);
    } catch (error) {
      if (error instanceof PasarelaNoDisponible) {
        this.log.warn(`notificación de la prueba sin confirmar todavía: ${error.message}`);
        throw new ServiceUnavailableException({ error: 'confirmacion_pendiente' });
      }
      throw error;
    }
    if (!n) {
      this.log.warn('notificación de la prueba con firma inválida');
      throw new UnauthorizedException({ error: 'firma_invalida' });
    }
    const fila = await this.actualizar(n.referencia, n.estado, n.importeCentavos, {
      notificacion: camposDeImporte(minima.data.data),
    });
    if (!fila) throw new NotFoundException({ error: 'prueba_desconocida' });
    return { recibida: true };
  }

  /** Pregunta a TropiPay por la prueba (por si la notificación no llegó). */
  async comprobar(id: string) {
    const pasarela = this.pasarela();
    if (!z.uuid().safeParse(id).success) throw new NotFoundException({ error: 'prueba_desconocida' });
    const r = await this.pool.query<{ referencia: string }>('SELECT referencia FROM prueba_pago_real WHERE id = $1', [
      id,
    ]);
    const referencia = r.rows[0]?.referencia;
    if (!referencia) throw new NotFoundException({ error: 'prueba_desconocida' });
    try {
      const externo = await pasarela.consultarEstado(referencia);
      return await this.actualizar(referencia, externo.estado, externo.importeCentavos, {});
    } catch (error) {
      if (error instanceof PasarelaNoDisponible)
        throw new ServiceUnavailableException({ error: 'pasarela_no_disponible', motivo: error.message });
      throw error;
    }
  }

  private async actualizar(
    referencia: string,
    estado: 'pendiente' | 'pagado' | 'fallido',
    importeCentavos: number,
    extra: Record<string, unknown>,
  ): Promise<FilaPrueba | null> {
    const movimientos = estado === 'pagado' ? await this.pasarela().resumenMovimientos(referencia) : [];
    const pagado = estado === 'pagado';
    const { rows } = await this.pool.query<FilaPrueba>(
      `UPDATE prueba_pago_real
          SET estado = CASE WHEN $2 THEN 'pagado' ELSE estado END,
              notificado_en = CASE WHEN $3 THEN now() ELSE notificado_en END,
              pagado_en = CASE WHEN $2 THEN coalesce(pagado_en, now()) ELSE pagado_en END,
              importe_confirmado_centavos = CASE WHEN $2 THEN $4 ELSE importe_confirmado_centavos END,
              detalle = detalle || $5::jsonb
        WHERE referencia = $1
        RETURNING ${COLUMNAS}`,
      [
        referencia,
        pagado,
        'notificacion' in extra,
        pagado ? importeCentavos : null,
        JSON.stringify({ ...extra, ...(pagado ? { movimientos } : {}), comprobadoEn: new Date().toISOString() }),
      ],
    );
    const fila = rows[0] ?? null;
    if (fila)
      this.log.log(
        `prueba de cobro real ${referencia}: ${fila.estado}` +
          (pagado ? `, TropiPay confirma ${importeCentavos} de ${fila.importeCentavos} centavos` : ''),
      );
    return fila;
  }
}
