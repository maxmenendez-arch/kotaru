import { Body, Controller, Get, HttpCode, Ip, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Autenticado, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { PacientesServicio, datosPaciente } from './pacientes.servicio';

const invitacion = z.object({ destino: z.string().min(3).max(254) });

@ApiTags('pacientes')
@ApiBearerAuth()
@Controller('pacientes')
export class PacientesController {
  constructor(private readonly pacientes: PacientesServicio) {}

  @Post()
  @Roles('cliente')
  crear(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.pacientes.crear(yo, validar(datosPaciente, cuerpo));
  }

  @Get()
  @Roles('cliente')
  listar(@Yo() yo: Identidad) {
    return this.pacientes.listar(yo);
  }

  /** Ficha con datos de salud: acceso por relación y lectura auditada. */
  @Get(':id')
  @Roles('cliente', 'prestador', 'coordinador', 'soporte', 'administrador')
  ficha(@Yo() yo: Identidad, @Param('id') id: string, @Ip() ip: string) {
    return this.pacientes.ficha(yo, id, ip);
  }

  @Put(':id')
  @Roles('cliente')
  actualizar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.pacientes.actualizar(yo, id, validar(datosPaciente, cuerpo));
  }

  /** Invita a un familiar a ver la bitácora y los avisos (no paga ni pide, no ve la ficha de salud). */
  @Post(':id/familiares')
  @Roles('cliente')
  invitar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.pacientes.invitarFamiliar(yo, id, validar(invitacion, cuerpo).destino);
  }
}

@ApiTags('pacientes')
@ApiBearerAuth()
@Controller('invitaciones')
export class InvitacionesController {
  constructor(private readonly pacientes: PacientesServicio) {}

  @Get()
  @Autenticado()
  mias(@Yo() yo: Identidad) {
    return this.pacientes.misInvitaciones(yo);
  }

  @Post(':id/aceptar')
  @HttpCode(200)
  @Autenticado()
  aceptar(@Yo() yo: Identidad, @Param('id') id: string) {
    if (!z.uuid().safeParse(id).success) return { estado: 'no_encontrada' };
    return this.pacientes.aceptarInvitacion(yo, id);
  }
}
