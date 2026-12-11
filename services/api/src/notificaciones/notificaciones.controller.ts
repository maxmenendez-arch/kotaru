import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Autenticado, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { NotificacionesServicio } from './notificaciones.servicio';

const dispositivo = z.object({
  token: z.string().min(10).max(4096),
  plataforma: z.enum(['android', 'ios', 'web']),
});

const ventana = z.object({
  desde: z.iso.datetime().optional(),
  hasta: z.iso.datetime().optional(),
});

@ApiTags('notificaciones')
@ApiBearerAuth()
@Controller()
export class NotificacionesController {
  constructor(private readonly notificaciones: NotificacionesServicio) {}

  /** Registra el token push del teléfono (las apps lo mandan al entrar y al renovarse el token). */
  @Post('yo/dispositivos')
  @HttpCode(200)
  @Autenticado()
  registrar(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    const d = validar(dispositivo, cuerpo);
    return this.notificaciones.registrarDispositivo(yo.usuarioId, d.token, d.plataforma);
  }

  /** Objetivo «aviso crítico entregado en < 2 min en el 95 %» en una ventana (por defecto, las últimas 24 h). */
  @Get('notificaciones/metricas')
  @Roles('coordinador', 'soporte', 'administrador')
  metricas(@Query() consulta: unknown) {
    const q = validar(ventana, consulta);
    const hasta = q.hasta ? new Date(q.hasta) : new Date();
    const desde = q.desde ? new Date(q.desde) : new Date(hasta.getTime() - 86_400_000);
    return this.notificaciones.metricas(desde, hasta);
  }

  /** Registro de entregas de una solicitud (canal, estado, intentos), sin destinos. */
  @Get('notificaciones/solicitud/:id')
  @Roles('coordinador', 'soporte', 'administrador')
  entregas(@Param('id') id: string) {
    return this.notificaciones.entregas(id);
  }
}
