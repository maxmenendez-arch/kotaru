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

/**
 * La pasarela no respondió o aún no confirma lo que dice la notificación. La API contesta 503
 * para que la pasarela reintente más tarde; nunca se da nada por pagado en este caso.
 */
export class PasarelaNoDisponible extends Error {
  constructor(motivo: string) {
    super(motivo);
    this.name = 'PasarelaNoDisponible';
  }
}

export interface ProveedorPago {
  readonly nombre: string;
  crearEnlace(op: OperacionCobro): Promise<EnlacePago>;
  /**
   * Devuelve la notificación si la firma es válida; `null` si no lo es. Puede ser asíncrona
   * cuando la pasarela exige confirmar con una consulta de servidor a servidor (TropiPay).
   */
  verificarNotificacion(
    cuerpo: unknown,
    cabeceras: Record<string, string | string[] | undefined>,
  ): NotificacionPago | null | Promise<NotificacionPago | null>;
  /** Consulta de servidor a servidor: la otra forma válida de confirmar un pago. */
  consultarEstado(idExterno: string): Promise<{ estado: EstadoExterno; importeCentavos: number }>;
}
