import { Body, Controller, Get, Ip, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { PanelServicio, altaTelefonica, filtroCola } from './panel.servicio';

/**
 * Panel de operaciones. Todos los endpoints exigen un rol del personal y, por la guardia de
 * acceso, una sesión abierta con doble factor: sin 2FA la respuesta es 403 «requiere_2fa».
 */
@ApiTags('panel')
@ApiBearerAuth()
@Controller('panel')
export class PanelController {
  constructor(private readonly panel: PanelServicio) {}

  /** Monitor: sin asignar, sin confirmar (< 24 h), check-ins tardíos (> 15 min), llamadas pendientes e incidencias. */
  @Get('monitor')
  @Roles('coordinador', 'soporte', 'administrador')
  monitor() {
    return this.panel.monitor();
  }

  /** Cola de solicitudes activas (o de un estado), urgentes primero y por hora de inicio. */
  @Get('cola')
  @Roles('coordinador', 'soporte', 'administrador')
  cola(@Query() consulta: unknown) {
    return this.panel.cola(validar(filtroCola, consulta).estado);
  }

  /** Cliente que llama: por su teléfono o email, con sus personas cuidadas (sin datos de salud). */
  @Get('clientes')
  @Roles('coordinador', 'soporte')
  cliente(@Query('destino') destino: unknown) {
    return this.panel.buscarCliente(validar(z.string().trim().min(3).max(254), destino));
  }

  /** Alta de una solicitud por teléfono en nombre del cliente, con motivo y auditada. */
  @Post('solicitudes')
  @Roles('coordinador')
  alta(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.panel.altaPorTelefono(yo, validar(altaTelefonica, cuerpo), ip);
  }
}
