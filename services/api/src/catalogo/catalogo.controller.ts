import { Body, Controller, Get, Headers, Ip, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { idiomaPreferido } from '@e24/textos';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { CatalogoServicio, datosServicio } from './catalogo.servicio';

const codigo = z.string().regex(/^[a-z][a-z0-9_]{2,59}$/);
const actor = (yo: Identidad, ip: string) => ({ usuarioId: yo.usuarioId, rol: 'administrador', ip });

@ApiTags('catalogo')
@Controller('catalogo')
export class CatalogoController {
  constructor(private readonly catalogo: CatalogoServicio) {}

  /** Servicios que se pueden pedir: solo los activos con autorización vigente, en el idioma del cliente. */
  @Get()
  @Publico()
  publico(@Query('idioma') idioma: string | undefined, @Headers('accept-language') acepta: string | undefined) {
    return this.catalogo.publico(idiomaPreferido(idioma ?? acepta));
  }

  @Get('todos')
  @ApiBearerAuth()
  @Roles('administrador', 'coordinador')
  todos() {
    return this.catalogo.todos();
  }

  @Get('por-vencer')
  @ApiBearerAuth()
  @Roles('administrador', 'coordinador')
  porVencer(@Query('dias') dias?: string) {
    return this.catalogo.porVencer(validar(z.coerce.number().int().min(0).max(365).default(30), dias));
  }

  /** Crea o edita un servicio y su autorización (no lo activa). */
  @Put(':codigo')
  @ApiBearerAuth()
  @Roles('administrador')
  guardar(@Param('codigo') c: string, @Body() cuerpo: unknown, @Yo() yo: Identidad, @Ip() ip: string) {
    return this.catalogo.guardar(validar(codigo, c), validar(datosServicio, cuerpo), actor(yo, ip));
  }

  /** Activa un servicio: exige base legal registrada y autorización no vencida. */
  @Post(':codigo/activar')
  @ApiBearerAuth()
  @Roles('administrador')
  activar(@Param('codigo') c: string, @Yo() yo: Identidad, @Ip() ip: string) {
    return this.catalogo.activar(validar(codigo, c), true, actor(yo, ip));
  }

  @Post(':codigo/desactivar')
  @ApiBearerAuth()
  @Roles('administrador')
  desactivar(@Param('codigo') c: string, @Yo() yo: Identidad, @Ip() ip: string) {
    return this.catalogo.activar(validar(codigo, c), false, actor(yo, ip));
  }
}
