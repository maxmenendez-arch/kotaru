import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { SustitucionServicio, cancelacionPrestador, marcaNoPresentado } from './sustitucion.servicio';

@ApiTags('sustitucion')
@ApiBearerAuth()
@Controller()
export class SustitucionController {
  constructor(private readonly sustitucion: SustitucionServicio) {}

  /** Confirmación obligatoria antes del turno (por defecto hasta 3 h antes). */
  @Post('prestadores/yo/turnos/:id/confirmar')
  @HttpCode(200)
  @Roles('prestador')
  confirmar(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.sustitucion.confirmar(yo, id);
  }

  /** Dejar un turno propio antes de que empiece: activa la sustitución; enfermedad y emergencia no penalizan. */
  @Post('prestadores/yo/turnos/:id/cancelar')
  @HttpCode(200)
  @Roles('prestador')
  cancelar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.sustitucion.cancelarPorPrestador(yo, id, validar(cancelacionPrestador, cuerpo));
  }

  /** No presentado: el turno empezó y nadie llegó. Sustitución urgente y penalización. */
  @Post('turnos/:id/no-presentado')
  @HttpCode(200)
  @Roles('coordinador')
  noPresentado(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.sustitucion.noPresentado(yo, validar(z.uuid(), id), validar(marcaNoPresentado, cuerpo).motivo);
  }

  /** Sustituciones (abiertas primero) para el monitor de la coordinación. */
  @Get('sustituciones')
  @Roles('coordinador', 'soporte', 'administrador')
  lista(@Query('abiertas') abiertas?: string) {
    return this.sustitucion.lista(abiertas === '1' || abiertas === 'true');
  }
}
