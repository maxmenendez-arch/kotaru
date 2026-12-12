import { registro } from '../comun/registro';

/**
 * Interfaz de notificaciones (SMS, push, email). El proveedor real se elige por
 * configuración; mientras no haya cuenta con un proveedor que entregue en Cuba se usa el
 * simulado (D-10). El outbox, los reintentos y el doble canal están en notificaciones.servicio.ts.
 */

export type Canal = 'sms' | 'email' | 'push';

export interface Mensaje {
  canal: Canal;
  destino: string;
  plantilla: string;
  datos: Record<string, string>;
  idioma: string;
  /** Texto ya compuesto en el idioma del destinatario (avisos del outbox). */
  texto?: string;
}

export interface Notificador {
  readonly nombre: string;
  enviar(mensaje: Mensaje): Promise<{ id: string }>;
}

/** Enmascara un destino para logs: +53••••4567, m••••@dominio.com. Nunca se registra el destino completo. */
export function enmascarar(destino: string): string {
  if (destino.includes('@')) {
    const [usuario, dominio] = destino.split('@');
    return `${usuario!.slice(0, 1)}••••@${dominio}`;
  }
  return `${destino.slice(0, 3)}••••${destino.slice(-4)}`;
}

/**
 * Proveedor simulado: no envía nada. Guarda los mensajes en memoria (para las pruebas y
 * para inspeccionarlos en desarrollo) y registra solo el destino enmascarado, nunca los
 * datos (un código de acceso jamás va a los logs).
 */
export class NotificadorSimulado implements Notificador {
  readonly nombre = 'simulado';
  readonly enviados: Mensaje[] = [];
  private secuencia = 0;

  constructor(private readonly silencioso = false) {}

  async enviar(mensaje: Mensaje): Promise<{ id: string }> {
    this.enviados.push(mensaje);
    if (this.enviados.length > 500) this.enviados.shift();
    if (!this.silencioso)
      registro('notificador').info(
        `[notificador simulado] ${mensaje.canal} «${mensaje.plantilla}» a ${enmascarar(mensaje.destino)}`,
        {
          canal: mensaje.canal,
          plantilla: mensaje.plantilla,
        },
      );
    return { id: `sim-${++this.secuencia}` };
  }

  ultimoPara(destino: string): Mensaje | undefined {
    return [...this.enviados].reverse().find((m) => m.destino === destino);
  }
}
