import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { EnlacePago, NotificacionPago, OperacionCobro, ProveedorPago } from './proveedor';

const notificacion = z.object({
  idEvento: z.string().min(1).max(100),
  idExterno: z.string().min(1).max(100),
  referencia: z.string().min(1).max(100),
  estado: z.enum(['pendiente', 'pagado', 'fallido']),
  importeCentavos: z.number().int().positive(),
});

export const CABECERA_FIRMA = 'x-e24-firma';

/**
 * Pasarela simulada: enlace de pago, página de pago de mentira y notificación firmada con
 * HMAC-SHA256, como una pasarela real. Nunca mueve dinero. Prohibida en producción.
 */
export class ProveedorPagoSimulado implements ProveedorPago {
  readonly nombre = 'simulado';

  constructor(
    private readonly pool: Pool,
    private readonly secreto: string,
    private readonly urlPublica: string,
  ) {}

  private firma(n: NotificacionPago): string {
    const texto = [n.idEvento, n.idExterno, n.referencia, n.estado, n.importeCentavos].join('|');
    return createHmac('sha256', this.secreto).update(texto).digest('hex');
  }

  async crearEnlace(op: OperacionCobro): Promise<EnlacePago> {
    const { rows } = await this.pool.query<{ id_externo: string; creado_en: Date }>(
      `INSERT INTO pasarela_simulada (id_externo, clave_idempotencia, referencia, importe_centavos, url_retorno)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (clave_idempotencia) DO UPDATE SET clave_idempotencia = excluded.clave_idempotencia
       RETURNING id_externo, creado_en`,
      [
        `sim_${randomBytes(9).toString('base64url')}`,
        op.claveIdempotencia,
        op.referencia,
        op.importeCentavos,
        op.urlRetorno,
      ],
    );
    const fila = rows[0]!;
    return {
      idExterno: fila.id_externo,
      url: `${this.urlPublica}/api/v1/pagos/simulado/${fila.id_externo}`,
      expiraEn: new Date(fila.creado_en.getTime() + 30 * 60_000),
    };
  }

  verificarNotificacion(
    cuerpo: unknown,
    cabeceras: Record<string, string | string[] | undefined>,
  ): NotificacionPago | null {
    const n = notificacion.safeParse(cuerpo);
    const firma = cabeceras[CABECERA_FIRMA];
    if (!n.success || typeof firma !== 'string' || !/^[0-9a-f]{64}$/.test(firma)) return null;
    const esperada = Buffer.from(this.firma(n.data), 'hex');
    return timingSafeEqual(esperada, Buffer.from(firma, 'hex')) ? n.data : null;
  }

  async consultarEstado(idExterno: string) {
    const { rows } = await this.pool.query<{ estado: 'pendiente' | 'pagado' | 'fallido'; importe_centavos: number }>(
      'SELECT estado, importe_centavos FROM pasarela_simulada WHERE id_externo = $1',
      [idExterno],
    );
    if (!rows[0]) throw new Error('pago desconocido en la pasarela simulada');
    return { estado: rows[0].estado, importeCentavos: rows[0].importe_centavos };
  }

  /** Lo que haría la persona en la página de la pasarela. Devuelve la notificación firmada que la pasarela enviaría. */
  async simularResultado(idExterno: string, estado: 'pagado' | 'fallido', importeCentavos?: number) {
    const { rows } = await this.pool.query<{ referencia: string; importe_centavos: number; url_retorno: string }>(
      `UPDATE pasarela_simulada SET estado = $2 WHERE id_externo = $1 AND estado = 'pendiente'
       RETURNING referencia, importe_centavos, url_retorno`,
      [idExterno, estado],
    );
    if (!rows[0]) return null;
    const cuerpo: NotificacionPago = {
      idEvento: `evt_${randomBytes(9).toString('base64url')}`,
      idExterno,
      referencia: rows[0].referencia,
      estado,
      importeCentavos: importeCentavos ?? rows[0].importe_centavos,
    };
    return { cuerpo, cabeceras: { [CABECERA_FIRMA]: this.firma(cuerpo) }, urlRetorno: rows[0].url_retorno };
  }

  /** Firma cualquier notificación (solo para pruebas). */
  firmarParaPruebas(n: NotificacionPago): string {
    return this.firma(n);
  }
}
