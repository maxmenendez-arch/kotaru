import { Body, Controller, Get, Ip, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { CLAVES_PUBLICAS } from './claves';
import { ConfiguracionServicio } from './configuracion.servicio';

const cambio = z.object({ valor: z.unknown(), version: z.number().int().min(1) });

@ApiTags('configuracion')
@Controller('configuracion')
export class ConfiguracionController {
  constructor(private readonly configuracion: ConfiguracionServicio) {}

  /** Lo que la web necesita sin sesión: feature flags y tasa de cambio fijada por el administrador. */
  @Get('publica')
  @Publico()
  async publica() {
    const entradas = await this.configuracion.todas();
    return Object.fromEntries(entradas.filter((e) => CLAVES_PUBLICAS.includes(e.clave)).map((e) => [e.clave, e.valor]));
  }

  @Get()
  @ApiBearerAuth()
  @Roles('administrador', 'coordinador', 'finanzas')
  todas() {
    return this.configuracion.todas();
  }

  /** Cambia una clave. Exige la versión leída (409 si otra persona la cambió antes). Queda auditado. */
  @Put(':clave')
  @ApiBearerAuth()
  @Roles('administrador')
  @ApiBody({
    schema: { type: 'object', required: ['valor', 'version'], properties: { valor: {}, version: { type: 'integer' } } },
  })
  async cambiar(@Param('clave') clave: string, @Body() cuerpo: unknown, @Yo() yo: Identidad, @Ip() ip: string) {
    const { valor, version } = validar(cambio, cuerpo);
    return this.configuracion.cambiar(clave, valor, version, { usuarioId: yo.usuarioId, rol: 'administrador', ip });
  }
}
