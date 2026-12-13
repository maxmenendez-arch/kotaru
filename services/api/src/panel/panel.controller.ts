import { BadRequestException, Body, Controller, Get, HttpCode, Ip, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { periodoIndicadores, resolverPeriodo } from './indicadores';
import { AccionesRetencionServicio, accionRetencion, cierreTarea } from './acciones-retencion.servicio';
import { AlertasServicio } from './alertas.servicio';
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
    private readonly accionesRetencion: AccionesRetencionServicio,
    private readonly sistema: SistemaServicio,
    private readonly alertasServicio: AlertasServicio,
  ) {}

  /** Monitor: sin asignar, sin confirmar (< 24 h), check-ins tardíos (> 15 min), llamadas pendientes e incidencias. */
  @Get('monitor')
  @Roles('coordinador', 'soporte', 'administrador')
  monitor() {
    return this.panel.monitor();
  }

  /**
   * Alertas sin ver que le tocan a quien pregunta (F1-47, D-95): coordinación, soporte y administración
   * ven SOS, incidencias críticas y retrasos de check-in; finanzas y administración, la conciliación.
   */
  @Get('alertas')
  @Roles('coordinador', 'soporte', 'finanzas', 'administrador')
  alertas(@Yo() yo: Identidad) {
    return this.alertasServicio.listar(yo);
  }

  /** Marca una alerta como vista (una vez; auditado como `alerta_vista`). */
  @Post('alertas/:id/vista')
  @HttpCode(200)
  @Roles('coordinador', 'soporte', 'finanzas', 'administrador')
  marcarVista(@Yo() yo: Identidad, @Param('id') id: string, @Ip() ip: string) {
    const { id: alerta } = validar(z.object({ id: z.string().regex(/^\d{1,18}$/) }), { id });
    return this.alertasServicio.marcarVista(yo, alerta, ip);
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

  /** Acciones de los últimos 30 días y bandeja de tareas abiertas de la coordinación (F1-42, D-87). */
  @Get('retencion/acciones')
  @Roles('coordinador', 'finanzas', 'administrador')
  accionesRetencionRecientes() {
    return this.accionesRetencion.listar();
  }

  /**
   * Acción sobre una señal de fuga (F1-42, D-87): encuesta al cliente, crédito de regreso o tarea para
   * la coordinación. Auditada; la misma encuesta o crédito al mismo par no se repite en 30 días.
   */
  @Post('retencion/acciones')
  @Roles('coordinador', 'administrador')
  accionRetencion(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.accionesRetencion.crear(yo, validar(accionRetencion, cuerpo), ip);
  }

  /** Marca hecha una tarea de la bandeja de retención, con una nota opcional. */
  @Post('retencion/tareas/:id/hecha')
  @HttpCode(200)
  @Roles('coordinador', 'administrador')
  cerrarTareaRetencion(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.accionesRetencion.cerrarTarea(yo, id, validar(cierreTarea, cuerpo ?? {}).nota, ip);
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
