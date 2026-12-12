import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { AsignacionServicio, asignacionManual, respuestaRechazo } from './asignacion.servicio';
import { LimiteFrecuencia } from '../comun/limites';

@ApiTags('asignacion')
@ApiBearerAuth()
@Controller('ofertas')
export class OfertasController {
  constructor(private readonly asignacion: AsignacionServicio) {}

  /** Ofertas pendientes con su tiempo límite. Sin dirección: se ve al aceptar. */
  @Get()
  @Roles('prestador')
  mias(@Yo() yo: Identidad) {
    return this.asignacion.misOfertas(yo);
  }

  @Post(':id/aceptar')
  @LimiteFrecuencia('ofertas')
  @HttpCode(200)
  @Roles('prestador')
  aceptar(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.asignacion.aceptar(yo, id);
  }

  /** Acepta todos los turnos ofrecidos de un plan; los que ya no caben pasan a otra persona. */
  @Post('plan/:solicitudId/aceptar')
  @LimiteFrecuencia('ofertas')
  @HttpCode(200)
  @Roles('prestador')
  aceptarPlan(@Yo() yo: Identidad, @Param('solicitudId') solicitudId: string) {
    return this.asignacion.aceptarPlan(yo, solicitudId);
  }

  /** Rechazar consume tu turno en el ciclo; enfermedad y emergencia no cuentan para la revisión de cuenta. */
  @Post(':id/rechazar')
  @LimiteFrecuencia('ofertas')
  @HttpCode(200)
  @Roles('prestador')
  rechazar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.asignacion.rechazar(yo, id, validar(respuestaRechazo, cuerpo));
  }
}

@ApiTags('asignacion')
@ApiBearerAuth()
@Controller()
export class AsignacionController {
  constructor(private readonly asignacion: AsignacionServicio) {}

  /** Explicación de la asignación: candidatos evaluados, descartes con motivo, índices, semilla y ofertas. */
  @Get('solicitudes/:id/asignacion')
  @Roles('coordinador', 'administrador')
  explicacion(@Param('id') id: string) {
    return this.asignacion.explicacion(validar(z.uuid(), id));
  }

  /** Asignación directa: motivo obligatorio, auditada y visible en el informe de equidad. */
  @Post('turnos/:id/asignar')
  @HttpCode(200)
  @Roles('coordinador')
  asignar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    const { prestadorId, motivo } = validar(asignacionManual, cuerpo);
    return this.asignacion.asignarManual(yo, id, prestadorId, motivo);
  }
}
