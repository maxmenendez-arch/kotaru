import { Body, Controller, Delete, Get, HttpCode, Ip, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { cabecerasArchivo } from '../archivos/almacen';
import { validar } from '../comun/validar';
import { Autenticado, Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { mesHabana } from '../liquidaciones/ganancias';
import { LiquidacionesServicio } from '../liquidaciones/liquidaciones.servicio';
import { DisponibilidadServicio, nuevaExcepcion, reglasSemanales } from './disponibilidad.servicio';
import { PrestadoresServicio, cambioEstado, revision, solicitudPrestador } from './prestadores.servicio';
import { LimiteFrecuencia } from '../comun/limites';

interface Respuesta {
  header(nombre: string, valor: string): unknown;
}

@ApiTags('prestadores')
@ApiBearerAuth()
@Controller('prestadores')
export class PrestadoresController {
  constructor(
    private readonly prestadores: PrestadoresServicio,
    private readonly disponibilidad: DisponibilidadServicio,
    private readonly liquidaciones: LiquidacionesServicio,
  ) {}

  /** Ganancias y pagos del mes (AAAA-MM de La Habana; por defecto, el actual) y horas frente a la media de la red. */
  @Get('yo/ganancias')
  @Roles('prestador')
  ganancias(@Yo() yo: Identidad, @Query() q: unknown) {
    const { mes } = validar(
      z.object({
        mes: z
          .string()
          .regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
          .optional(),
      }),
      q,
    );
    return this.liquidaciones.ganancias(yo.usuarioId, mes ?? mesHabana(Date.now()));
  }

  /** Semana tipo en hora local de La Habana. Sustituye la anterior. */
  @Put('yo/disponibilidad')
  @Autenticado()
  semana(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.disponibilidad.fijarSemana(yo, validar(reglasSemanales, cuerpo).reglas);
  }

  @Get('yo/disponibilidad')
  @Autenticado()
  miDisponibilidad(@Yo() yo: Identidad) {
    return this.disponibilidad.resumen(yo.usuarioId);
  }

  /** Bloqueo (enfermedad, viaje…) o extra puntual. */
  @Post('yo/disponibilidad/excepciones')
  @Autenticado()
  excepcion(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.disponibilidad.agregarExcepcion(yo, validar(nuevaExcepcion, cuerpo));
  }

  @Delete('yo/disponibilidad/excepciones/:id')
  @HttpCode(204)
  @Autenticado()
  async quitar(@Yo() yo: Identidad, @Param('id') id: string): Promise<void> {
    await this.disponibilidad.quitarExcepcion(yo, id);
  }

  /** Alta de un candidato: datos, zonas, servicios y referencias (cifradas). */
  @Post('solicitud')
  @LimiteFrecuencia('registro')
  @Autenticado()
  solicitar(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.prestadores.solicitar(yo, validar(solicitudPrestador, cuerpo));
  }

  @Post('yo/codigo-conducta')
  @HttpCode(200)
  @Autenticado()
  codigoConducta(@Yo() yo: Identidad) {
    return this.prestadores.aceptarCodigoConducta(yo);
  }

  /** Turnos propios de los próximos 14 días (asignados, confirmados o en curso), con la dirección. */
  @Get('yo/agenda')
  @Roles('prestador')
  agenda(@Yo() yo: Identidad) {
    return this.prestadores.agenda(yo);
  }

  @Get('yo')
  @Autenticado()
  yo(@Yo() yo: Identidad) {
    return this.prestadores.miPerfil(yo);
  }

  /** Sube un documento como cuerpo binario (JPEG, PNG, WebP o PDF, máximo 5 MB): ?tipo=carne_identidad&vencimiento=AAAA-MM-DD */
  @Post('yo/documentos')
  @LimiteFrecuencia('registro')
  @Autenticado()
  subir(
    @Yo() yo: Identidad,
    @Query('tipo') tipo: string,
    @Query('vencimiento') vencimiento: string | undefined,
    @Body() datos: unknown,
  ) {
    return this.prestadores.subirDocumento(yo, tipo, vencimiento, datos);
  }

  @Get(':id')
  @Roles('verificador', 'coordinador', 'administrador')
  expediente(@Param('id') id: string) {
    return this.prestadores.expediente(validar(z.uuid(), id));
  }

  /** Entrevista, aprobación o rechazo (verificación); suspensión o baja (coordinación). Auditado. */
  @Post(':id/estado')
  @HttpCode(200)
  @Roles('verificador', 'coordinador', 'administrador')
  estado(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.prestadores.cambiarEstado(yo, validar(z.uuid(), id), validar(cambioEstado, cuerpo), ip);
  }
}

@ApiTags('prestadores')
@ApiBearerAuth()
@Controller('verificacion')
export class VerificacionController {
  constructor(private readonly prestadores: PrestadoresServicio) {}

  @Get('cola')
  @Roles('verificador', 'coordinador')
  cola() {
    return this.prestadores.colaVerificacion();
  }

  @Get('por-vencer')
  @Roles('verificador', 'coordinador')
  porVencer(@Query('dias') dias?: string) {
    return this.prestadores.porVencer(validar(z.coerce.number().int().min(0).max(365).default(30), dias));
  }
}

@ApiTags('prestadores')
@Controller('documentos')
export class DocumentosController {
  constructor(private readonly prestadores: PrestadoresServicio) {}

  /** Enlace firmado de 5 minutos para ver el documento (la consulta queda auditada). */
  @Get(':id/enlace')
  @ApiBearerAuth()
  @Roles('verificador', 'coordinador')
  enlace(@Yo() yo: Identidad, @Param('id') id: string, @Ip() ip: string) {
    return this.prestadores.enlaceDocumento(yo, id, ip);
  }

  @Post(':id/revision')
  @HttpCode(200)
  @ApiBearerAuth()
  @Roles('verificador')
  revisar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.prestadores.revisarDocumento(yo, id, validar(revision, cuerpo), ip);
  }

  /** Solo con enlace firmado vigente: no necesita sesión, pero caduca a los 5 minutos. */
  @Get(':id/archivo')
  @Publico()
  async archivo(
    @Param('id') id: string,
    @Query('expira') expira: string,
    @Query('firma') firma: string,
    @Res({ passthrough: true }) res: Respuesta,
  ) {
    const { datos, tipoMime } = await this.prestadores.archivoFirmado(id, Number(expira), String(firma ?? ''));
    res.header('content-type', tipoMime);
    res.header('cache-control', 'no-store');
    res.header('x-content-type-options', 'nosniff');
    for (const [nombre, valor] of Object.entries(cabecerasArchivo(tipoMime, id))) res.header(nombre, valor);
    return datos;
  }
}
