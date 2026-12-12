import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { AsignacionServicio } from '../asignacion/asignacion.servicio';
import { SolicitudesServicio, cotizacion, nuevaSolicitud, transicionManual } from './solicitudes.servicio';
import { LimiteFrecuencia } from '../comun/limites';

const conMotivo = z.object({ motivo: z.string().trim().min(3).max(500) });

@ApiTags('solicitudes')
@ApiBearerAuth()
@Controller('solicitudes')
export class SolicitudesController {
  constructor(
    private readonly solicitudes: SolicitudesServicio,
    private readonly asignacion: AsignacionServicio,
  ) {}

  /** Precio cerrado al instante, sin sesión: la familia lo ve antes de registrarse. */
  @Post('cotizar')
  @HttpCode(200)
  @Publico()
  cotizar(@Body() cuerpo: unknown) {
    return this.solicitudes.cotizar(validar(cotizacion, cuerpo));
  }

  /** Igual que cotizar, con las reglas de efectivo de este cliente (nuevo, pérdida del efectivo). */
  @Post('formas-pago')
  @HttpCode(200)
  @Roles('cliente')
  formasPago(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.solicitudes.cotizar(validar(cotizacion, cuerpo), Date.now(), yo);
  }

  /** Crea la solicitud en borrador con precio cerrado y política de cancelación. */
  @Post()
  @LimiteFrecuencia('registro')
  @Roles('cliente')
  crear(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.solicitudes.crear(yo, validar(nuevaSolicitud, cuerpo));
  }

  @Post(':id/confirmar')
  @HttpCode(200)
  @Roles('cliente')
  async confirmar(@Yo() yo: Identidad, @Param('id') id: string) {
    const r = await this.solicitudes.confirmar(yo, id);
    if (r.estado === 'buscando') await this.asignacion.procesar();
    return r;
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @Roles('cliente')
  cancelar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.solicitudes.cancelar(yo, id, validar(conMotivo, cuerpo).motivo);
  }

  /** Para el botón «Volver a pedir a [nombre]». */
  @Get('prestadores-anteriores')
  @Roles('cliente')
  prestadoresAnteriores(@Yo() yo: Identidad) {
    return this.solicitudes.prestadoresAnteriores(yo);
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
  async transicion(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    const { a, motivo } = validar(transicionManual, cuerpo);
    const r = await this.solicitudes.transicionManual(yo, id, a, motivo);
    if (a === 'buscando') await this.asignacion.procesar();
    return r;
  }
}
