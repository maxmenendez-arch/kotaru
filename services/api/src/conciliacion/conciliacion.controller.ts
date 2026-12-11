import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles } from '../identidad/acceso';
import { ConciliacionServicio } from './conciliacion.servicio';

const ROLES = ['finanzas', 'administrador'] as const;

/** Conciliación diaria contra la pasarela (finanzas y administración, con doble factor). */
@ApiTags('conciliacion')
@ApiBearerAuth()
@Controller('conciliaciones')
export class ConciliacionController {
  constructor(private readonly conciliacion: ConciliacionServicio) {}

  @Get()
  @Roles(...ROLES)
  listar() {
    return this.conciliacion.listar();
  }

  @Get('alertas')
  @Roles(...ROLES)
  alertas() {
    return this.conciliacion.alertas();
  }

  /** Repite la conciliación de un día (la del worker corre sola cada mañana). */
  @Post()
  @HttpCode(200)
  @Roles(...ROLES)
  conciliar(@Query() q: unknown) {
    const { fecha } = validar(z.object({ fecha: z.iso.date() }), q);
    return this.conciliacion.conciliar(fecha);
  }
}
