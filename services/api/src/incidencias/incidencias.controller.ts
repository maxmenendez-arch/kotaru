import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { CalificacionesServicio, ETIQUETAS, nuevaCalificacion, revisionCalificacion } from './calificaciones.servicio';
import {
  filtroIncidencias,
  IncidenciasServicio,
  NUMEROS_EMERGENCIA,
  nuevaEvidencia,
  nuevaIncidencia,
  nuevoSos,
  resolucionIncidencia,
} from './incidencias.servicio';

const PERSONAL = ['coordinador', 'soporte', 'administrador'] as const;

/** Incidencias por turno, botón SOS y números de emergencia (F1-28). */
@ApiTags('incidencias')
@ApiBearerAuth()
@Controller()
export class IncidenciasController {
  constructor(
    private readonly incidencias: IncidenciasServicio,
    private readonly calificaciones: CalificacionesServicio,
  ) {}

  /** Etiquetas que puede usar cada parte al calificar. */
  @Get('calificaciones/etiquetas')
  @Roles('cliente', 'prestador', ...PERSONAL)
  etiquetas() {
    return ETIQUETAS;
  }

  /** Calificación mutua de 1 a 5 con el turno completado (hasta 7 días). Se publica cuando califican los dos o a los 7 días. */
  @Post('turnos/:id/calificacion')
  @Roles('cliente', 'prestador')
  calificar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.calificaciones.calificar(yo, id, validar(nuevaCalificacion, cuerpo));
  }

  @Get('turnos/:id/calificacion')
  @Roles('cliente', 'prestador', ...PERSONAL)
  verCalificacion(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.calificaciones.verTurno(yo, id);
  }

  /** Notas menores de 3 pendientes de revisión de la coordinación. */
  @Get('calificaciones/revision')
  @Roles(...PERSONAL)
  revision(@Yo() yo: Identidad) {
    return this.calificaciones.pendientesRevision(yo);
  }

  @Post('calificaciones/:id/revisar')
  @Roles(...PERSONAL)
  revisar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.calificaciones.revisar(yo, id, validar(revisionCalificacion, cuerpo));
  }

  /** Números de emergencia de Cuba (pendientes de verificar) y el protocolo: llamar primero a emergencias. */
  @Get('emergencias/numeros')
  @Roles('cliente', 'observador', 'prestador', ...PERSONAL)
  numeros() {
    return NUMEROS_EMERGENCIA;
  }

  /** Botón SOS de las dos apps: alerta inmediata a la coordinación (push y SMS) y números de emergencia. */
  @Post('turnos/:id/sos')
  @Roles('cliente', 'prestador')
  sos(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.incidencias.sos(yo, id, validar(nuevoSos, cuerpo ?? {}));
  }

  @Post('turnos/:id/incidencias')
  @Roles('cliente', 'prestador', ...PERSONAL)
  reportar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.incidencias.reportar(yo, id, validar(nuevaIncidencia, cuerpo));
  }

  @Get('incidencias')
  @Roles(...PERSONAL)
  listar(@Yo() yo: Identidad, @Query() q: unknown) {
    return this.incidencias.listar(yo, validar(filtroIncidencias, q));
  }

  @Get('incidencias/:id')
  @Roles('cliente', 'prestador', ...PERSONAL)
  detalle(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.incidencias.detalle(yo, id);
  }

  @Post('incidencias/:id/tomar')
  @Roles(...PERSONAL)
  tomar(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.incidencias.tomar(yo, id);
  }

  @Post('incidencias/:id/evidencias')
  @Roles(...PERSONAL)
  evidencia(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.incidencias.agregarEvidencia(yo, id, validar(nuevaEvidencia, cuerpo));
  }

  @Post('incidencias/:id/resolver')
  @Roles(...PERSONAL)
  resolver(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.incidencias.resolver(yo, id, validar(resolucionIncidencia, cuerpo));
  }
}
