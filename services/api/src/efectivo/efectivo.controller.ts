import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { EfectivoServicio, marcarEfectivo, responderEfectivo } from './efectivo.servicio';

@ApiTags('efectivo')
@ApiBearerAuth()
@Controller()
export class EfectivoController {
  constructor(private readonly efectivo: EfectivoServicio) {}

  /** El prestador marca «cobrado en efectivo» (en USD o en CUP a la tasa del día). */
  @Post('turnos/:id/efectivo')
  @HttpCode(200)
  @Roles('prestador')
  marcar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.efectivo.marcar(yo, id, validar(marcarEfectivo, cuerpo).moneda);
  }

  /** El cliente ve lo que el prestador dice haber cobrado, para confirmarlo o no. */
  @Get('turnos/:id/efectivo')
  @Roles('cliente', 'coordinador', 'administrador')
  ver(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.efectivo.verComoCliente(yo, id);
  }

  /** Confirmación del cliente en su app o de la coordinación por teléfono; «no conforme» abre disputa. */
  @Post('turnos/:id/efectivo/respuesta')
  @HttpCode(200)
  @Roles('cliente', 'coordinador', 'administrador')
  responder(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    const r = validar(responderEfectivo, cuerpo);
    return this.efectivo.responder(yo, id, r.conforme, r.motivo);
  }

  /** Cobros en efectivo sin confirmar: la coordinación llama al cliente. */
  @Get('efectivo/pendientes')
  @Roles('coordinador', 'administrador')
  pendientes() {
    return this.efectivo.pendientes();
  }

  /** Saldo del prestador con su deuda de efectivo y si aún puede recibir servicios en efectivo. */
  @Get('prestadores/yo/saldo')
  @Roles('prestador')
  saldo(@Yo() yo: Identidad) {
    return this.efectivo.saldoPrestador(yo);
  }
}
