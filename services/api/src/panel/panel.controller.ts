import { BadRequestException, Body, Controller, Get, HttpCode, Ip, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { periodoIndicadores, resolverPeriodo } from './indicadores';
import { IndicadoresServicio } from './indicadores.servicio';
import { PanelServicio, altaTelefonica, filtroCola } from './panel.servicio';
import { RetencionServicio } from './retencion.servicio';
import { SistemaServicio } from './sistema.servicio';

const buscarCliente = z.object({ destino: z.string().trim().min(3).max(254) });

/**
 * Panel de operaciones. Todos los endpoints exigen un rol del personal y, por la guardia de
 * acceso, una sesión abierta con doble factor: sin 2FA la respuesta es 403 «requiere_2fa».
 */
@ApiTags('panel')
@ApiBearerAuth()
@Controller('panel')
export class PanelController {
  constructor(
    private readonly panel: PanelServicio,
    private readonly indicadoresClave: IndicadoresServicio,
    private readonly retencionServicio: RetencionServicio,
    private readonly sistema: SistemaServicio,
  ) {}

  /** Monitor: sin asignar, sin confirmar (< 24 h), check-ins tardíos (> 15 min), llamadas pendientes e incidencias. */
  @Get('monitor')
  @Roles('coordinador', 'soporte', 'administrador')
  monitor() {
    return this.panel.monitor();
  }

  /** Cola de solicitudes activas (o de un estado), urgentes primero y por hora de inicio. */
  @Get('cola')
  @Roles('coordinador', 'soporte', 'administrador')
  cola(@Query() consulta: unknown) {
    return this.panel.cola(validar(filtroCola, consulta).estado);
  }

  /**
   * Cliente que llama: por su teléfono o email, con sus personas cuidadas (sin datos de salud).
   * POST con el destino en el cuerpo: los datos personales nunca van en la URL (F1-38, D-71).
   */
  @Post('clientes/buscar')
  @HttpCode(200)
  @Roles('coordinador', 'soporte')
  cliente(@Body() cuerpo: unknown) {
    return this.panel.buscarCliente(validar(buscarCliente, cuerpo).destino);
  }

  /** Alta de una solicitud por teléfono en nombre del cliente, con motivo y auditada. */
  @Post('solicitudes')
  @Roles('coordinador')
  alta(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.panel.altaPorTelefono(yo, validar(altaTelefonica, cuerpo), ip);
  }

  /** Indicadores clave de la especificación con su meta (por defecto, los últimos 30 días; como mucho 62). */
  @Get('indicadores')
  @Roles('coordinador', 'finanzas', 'administrador')
  indicadores(@Query() consulta: unknown) {
    const periodo = resolverPeriodo(validar(periodoIndicadores, consulta));
    if (!periodo) throw new BadRequestException({ error: 'rango_invalido' });
    return this.indicadoresClave.calcular(periodo.desde, periodo.hasta);
  }

  /**
   * Retención y fuga (F1-42, D-85): recompra a 30, 60 y 90 días por cohortes, clientes con 2 o más
   * servicios y señales de fuga por par cliente-prestador (solo identificadores y recuentos).
   */
  @Get('retencion')
  @Roles('coordinador', 'finanzas', 'administrador')
  retencion(@Query() consulta: unknown) {
    const periodo = resolverPeriodo(validar(periodoIndicadores, consulta));
    if (!periodo) throw new BadRequestException({ error: 'rango_invalido' });
    return this.retencionServicio.calcular(periodo.desde, periodo.hasta);
  }

  /**
   * Estado técnico (F1-41, D-83): versión, peticiones y latencias de la última hora, latido del
   * worker, última copia de seguridad, avisos sin entregar y las alertas que salen de ahí.
   */
  @Get('sistema')
  @Roles('coordinador', 'soporte', 'administrador')
  estadoSistema() {
    return this.sistema.estado();
  }
}
