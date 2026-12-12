import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Entorno } from '../config/entorno';
import { ENTORNO } from '../db/tokens';
import { Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { PagosServicio } from './pagos.servicio';
import { PROVEEDOR_PAGO, type ProveedorPago } from './proveedor';
import { ProveedorPagoSimulado } from './simulado';
import { LimiteFrecuencia } from '../comun/limites';

interface Respuesta {
  status(codigo: number): Respuesta;
  header(nombre: string, valor: string): Respuesta;
  send(cuerpo?: string): void;
}

@ApiTags('pagos')
@Controller()
export class PagosController {
  constructor(
    private readonly pagos: PagosServicio,
    @Inject(PROVEEDOR_PAGO) private readonly proveedor: ProveedorPago,
    @Inject(ENTORNO) private readonly entorno: Entorno,
  ) {}

  /** Enlace de pago con tarjeta de una solicitud (el mismo si ya hay uno vigente). */
  @Post('solicitudes/:id/pago')
  @LimiteFrecuencia('pagos')
  @HttpCode(200)
  @Roles('cliente')
  iniciar(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.pagos.iniciar(yo, id);
  }

  /** Propina al prestador de un turno completado: enlace de pago aparte (D-57). */
  @Post('turnos/:id/propina')
  @LimiteFrecuencia('pagos')
  @HttpCode(200)
  @Roles('cliente')
  propina(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: { importeCentavos?: unknown } | undefined) {
    return this.pagos.propina(yo, id, cuerpo?.importeCentavos);
  }

  /** Si ya dejó propina en el turno, si aún puede y los importes sugeridos. */
  @Get('turnos/:id/propina')
  @Roles('cliente')
  verPropina(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.pagos.verPropina(yo, id);
  }

  /** Estado del pago para la pantalla de vuelta: nunca se fía de la redirección del navegador. */
  @Get('pagos/:id')
  @Roles('cliente')
  estado(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.pagos.estado(yo, id);
  }

  /** Notificación firmada de la pasarela (servidor a servidor). */
  @Post('pagos/notificacion/:proveedor')
  @LimiteFrecuencia('notificacion_pago')
  @HttpCode(200)
  @Publico()
  notificacion(
    @Param('proveedor') proveedor: string,
    @Body() cuerpo: unknown,
    @Headers() cabeceras: Record<string, string | string[] | undefined>,
  ) {
    return this.pagos.recibirNotificacion(proveedor, cuerpo, cabeceras);
  }

  // ——— Pasarela simulada (nunca en producción) ———

  private simulado(): ProveedorPagoSimulado {
    if (!(this.proveedor instanceof ProveedorPagoSimulado) || this.entorno.E24_ENTORNO === 'produccion')
      throw new ForbiddenException({ error: 'pasarela_simulada_no_disponible' });
    return this.proveedor;
  }

  /** Página de pago de mentira: dos botones. No pide datos de tarjeta. */
  @Get('pagos/simulado/:idExterno')
  @Publico()
  pagina(@Param('idExterno') idExterno: string, @Res() res: Respuesta) {
    this.simulado();
    const id = encodeURIComponent(idExterno);
    res
      .status(200)
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'")
      .send(
        `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
          `<title>Pasarela simulada</title><body style="font:18px system-ui;max-width:30rem;margin:2rem auto;padding:0 1rem">` +
          `<h1>Pasarela de pago SIMULADA</h1><p>Esto no es un pago real: no se mueve dinero ni se piden datos de tarjeta.</p>` +
          `<form method="post" action="/api/v1/pagos/simulado/${id}/pagado"><button style="font:inherit;min-height:56px;width:100%">Simular pago aceptado</button></form>` +
          `<form method="post" action="/api/v1/pagos/simulado/${id}/fallido" style="margin-top:1rem"><button style="font:inherit;min-height:48px;width:100%">Simular pago rechazado</button></form>`,
      );
  }

  /** Lo que la pasarela haría tras el pago: enviar la notificación firmada y devolver al navegador. */
  @Post('pagos/simulado/:idExterno/:resultado')
  @LimiteFrecuencia('notificacion_pago')
  @Publico()
  async simular(@Param('idExterno') idExterno: string, @Param('resultado') resultado: string, @Res() res: Respuesta) {
    const simulado = this.simulado();
    if (resultado !== 'pagado' && resultado !== 'fallido')
      throw new ForbiddenException({ error: 'resultado_invalido' });
    const r = await simulado.simularResultado(idExterno, resultado);
    if (!r) {
      res
        .status(409)
        .header('Content-Type', 'application/json')
        .send(JSON.stringify({ error: 'pago_ya_resuelto' }));
      return;
    }
    await this.pagos.recibirNotificacion(simulado.nombre, r.cuerpo, r.cabeceras);
    // La vuelta al navegador no lleva el resultado: la app pregunta a la API.
    res.status(303).header('Location', r.urlRetorno).send();
  }
}
