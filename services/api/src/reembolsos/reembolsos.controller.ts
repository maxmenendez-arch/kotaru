import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import {
  ROLES_APRUEBAN_REEMBOLSO,
  ROLES_PIDEN_REEMBOLSO,
  ReembolsosServicio,
  filtroReembolsos,
  pedirReembolso,
  resolverReembolso,
} from './reembolsos.servicio';

/** Reembolsos manuales desde el panel (personal con doble factor). */
@ApiTags('reembolsos')
@ApiBearerAuth()
@Controller('reembolsos')
export class ReembolsosController {
  constructor(private readonly reembolsos: ReembolsosServicio) {}

  @Get()
  @Roles(...ROLES_PIDEN_REEMBOLSO)
  listar(@Query() q: unknown) {
    const f = validar(filtroReembolsos.extend({ solicitudId: z.uuid().optional() }), q);
    return this.reembolsos.listar(f.estado, f.solicitudId);
  }

  /** Total o parcial; por encima del umbral queda «pendiente_aprobacion». */
  @Post()
  @Roles(...ROLES_PIDEN_REEMBOLSO)
  pedir(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.reembolsos.pedir(yo, validar(pedirReembolso, cuerpo));
  }

  @Post(':id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_APRUEBAN_REEMBOLSO)
  aprobar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.reembolsos.aprobar(yo, id, validar(resolverReembolso, cuerpo).nota);
  }

  @Post(':id/rechazar')
  @HttpCode(200)
  @Roles(...ROLES_APRUEBAN_REEMBOLSO)
  rechazar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.reembolsos.rechazar(yo, id, validar(resolverReembolso, cuerpo).nota);
  }
}
