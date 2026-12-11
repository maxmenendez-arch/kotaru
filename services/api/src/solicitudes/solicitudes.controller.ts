import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { SolicitudesServicio, cotizacion, nuevaSolicitud, transicionManual } from './solicitudes.servicio';

const conMotivo = z.object({ motivo: z.string().trim().min(3).max(500) });

@ApiTags('solicitudes')
@ApiBearerAuth()
@Controller('solicitudes')
export class SolicitudesController {
  constructor(private readonly solicitudes: SolicitudesServicio) {}

  /** Precio cerrado al instante, sin sesión: la familia lo ve antes de registrarse. */
  @Post('cotizar')
  @HttpCode(200)
  @Publico()
  cotizar(@Body() cuerpo: unknown) {
    return this.solicitudes.cotizar(validar(cotizacion, cuerpo));
  }

  /** Crea la solicitud en borrador con precio cerrado y política de cancelación. */
  @Post()
  @Roles('cliente')
  crear(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.solicitudes.crear(yo, validar(nuevaSolicitud, cuerpo));
  }

  @Post(':id/confirmar')
  @HttpCode(200)
  @Roles('cliente')
  confirmar(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.solicitudes.confirmar(yo, id);
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @Roles('cliente')
  cancelar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.solicitudes.cancelar(yo, id, validar(conMotivo, cuerpo).motivo);
  }

  @Get()
  @Roles('cliente')
  listar(@Yo() yo: Identidad) {
    return this.solicitudes.listar(yo);
  }

  @Get(':id')
  @Roles('cliente', 'coordinador', 'soporte', 'administrador')
  detalle(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.solicitudes.detalle(yo, id);
  }

  /** Cambio manual de la coordinación, con motivo obligatorio y dentro de la tabla de transiciones. */
  @Post(':id/transicion')
  @HttpCode(200)
  @Roles('coordinador')
  transicion(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    const { a, motivo } = validar(transicionManual, cuerpo);
    return this.solicitudes.transicionManual(yo, id, a, motivo);
  }
}
