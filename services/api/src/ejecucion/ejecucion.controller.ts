import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import {
  EjecucionServicio,
  confirmacionCheckout,
  datosCheckin,
  datosCheckout,
  pedidoHorasExtra,
  respuestaHorasExtra,
} from './ejecucion.servicio';

/** Ejecución del servicio (F1-25): check-in, check-out y horas extra. Lo del móvil exige `Idempotency-Key`. */
@ApiTags('ejecucion')
@ApiBearerAuth()
@Controller()
export class EjecucionController {
  constructor(private readonly ejecucion: EjecucionServicio) {}

  /** Código de 4 dígitos del turno: lo ve el cliente en su app; la coordinación lo dicta o lo regenera. */
  @Get('turnos/:id/codigo-checkin')
  @Roles('cliente', 'coordinador', 'administrador')
  codigo(@Yo() yo: Identidad, @Param('id') id: string, @Query('regenerar') regenerar?: string) {
    return this.ejecucion.codigo(yo, id, regenerar === '1' || regenerar === 'true');
  }

  @Post('prestadores/yo/turnos/:id/checkin')
  @HttpCode(200)
  @Roles('prestador')
  checkin(
    @Yo() yo: Identidad,
    @Param('id') id: string,
    @Headers('idempotency-key') clave: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ejecucion.checkin(yo, id, clave ?? '', validar(datosCheckin, cuerpo));
  }

  @Post('prestadores/yo/turnos/:id/checkout')
  @HttpCode(200)
  @Roles('prestador')
  checkout(
    @Yo() yo: Identidad,
    @Param('id') id: string,
    @Headers('idempotency-key') clave: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ejecucion.checkout(yo, id, clave ?? '', validar(datosCheckout, cuerpo));
  }

  /** Confirmación del check-out: el cliente, un familiar activo del paciente o la coordinación por teléfono. */
  @Post('turnos/:id/confirmar-checkout')
  @HttpCode(200)
  @Roles('cliente', 'observador', 'coordinador', 'administrador')
  confirmarCheckout(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.ejecucion.confirmarCheckout(yo, id, validar(confirmacionCheckout, cuerpo));
  }

  @Post('turnos/:id/horas-extra')
  @HttpCode(201)
  @Roles('cliente')
  pedirHorasExtra(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.ejecucion.pedirHorasExtra(yo, id, validar(pedidoHorasExtra, cuerpo).minutos);
  }

  @Post('prestadores/yo/horas-extra/:id/responder')
  @HttpCode(200)
  @Roles('prestador')
  responderHorasExtra(
    @Yo() yo: Identidad,
    @Param('id') id: string,
    @Headers('idempotency-key') clave: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ejecucion.responderHorasExtra(yo, id, clave ?? '', validar(respuestaHorasExtra, cuerpo).acepta);
  }

  /** Turnos con más de 15 min de retraso sin check-in (monitor de la coordinación). */
  @Get('turnos/retrasos')
  @Roles('coordinador', 'soporte', 'administrador')
  retrasos() {
    return this.ejecucion.retrasos();
  }
}
