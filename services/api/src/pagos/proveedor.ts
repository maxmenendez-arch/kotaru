/**
 * Interfaz de pasarela de pago (PaymentProvider). TropiPay (F1-18) y el simulador la cumplen;
 * cambiar de pasarela no toca la lógica de pagos.
 */
export const PROVEEDOR_PAGO = Symbol('PROVEEDOR_PAGO');

export interface OperacionCobro {
  /** Nuestro id de pago: vuelve en la notificación. */
  referencia: string;
  importeCentavos: number;
  moneda: 'USD';
  descripcion: string;
  urlRetorno: string;
  urlNotificacion: string;
  /** La pasarela no crea dos cobros con la misma clave (reintentos seguros). */
  claveIdempotencia: string;
}

export interface EnlacePago {
  idExterno: string;
  url: string;
  expiraEn: Date;
}

export type EstadoExterno = 'pendiente' | 'pagado' | 'fallido';

/** Notificación ya verificada (firma correcta) y normalizada. */
export interface NotificacionPago {
  idEvento: string;
  idExterno: string;
  referencia: string;
  estado: EstadoExterno;
  importeCentavos: number;
}

export interface ProveedorPago {
  readonly nombre: string;
  crearEnlace(op: OperacionCobro): Promise<EnlacePago>;
  /** Devuelve la notificación si la firma es válida; `null` si no lo es. */
  verificarNotificacion(
    cuerpo: unknown,
    cabeceras: Record<string, string | string[] | undefined>,
  ): NotificacionPago | null;
  /** Consulta de servidor a servidor: la otra forma válida de confirmar un pago. */
  consultarEstado(idExterno: string): Promise<{ estado: EstadoExterno; importeCentavos: number }>;
}
