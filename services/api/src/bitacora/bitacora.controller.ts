import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { AVISO_BITACORA, BitacoraServicio, PLANTILLAS, filtroBitacora, loteBitacora } from './bitacora.servicio';

interface Respuesta {
  header(nombre: string, valor: string): unknown;
}

const LECTORES = ['cliente', 'observador', 'prestador', 'coordinador', 'soporte', 'administrador'] as const;

/** Bitácora de cuidados (F1-26): sincronización desde el teléfono, lectura y exportación a PDF. */
@ApiTags('bitacora')
@ApiBearerAuth()
@Controller()
export class BitacoraController {
  constructor(private readonly bitacora: BitacoraServicio) {}

  /** Tipos y campos de cada plantilla, con el aviso que la app muestra siempre. */
  @Get('bitacora/plantillas')
  @Roles(...LECTORES)
  plantillas() {
    return {
      aviso: AVISO_BITACORA,
      tipos: Object.entries(PLANTILLAS).map(([tipo, esquema]) => ({ tipo, campos: Object.keys(esquema.shape) })),
    };
  }

  /** Lote de entradas del teléfono (hasta 100). Repetir una entrada (mismo `idLocal`) no la duplica. */
  @Post('prestadores/yo/bitacora')
  @HttpCode(200)
  @Roles('prestador')
  sincronizar(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.bitacora.sincronizar(yo, validar(loteBitacora, cuerpo));
  }

  @Get('pacientes/:id/bitacora')
  @Roles(...LECTORES)
  listar(@Yo() yo: Identidad, @Param('id') id: string, @Query() q: unknown) {
    return this.bitacora.listar(yo, id, validar(filtroBitacora, q));
  }

  @Get('pacientes/:id/bitacora/pdf')
  @Roles(...LECTORES)
  async pdf(
    @Yo() yo: Identidad,
    @Param('id') id: string,
    @Query() q: unknown,
    @Res({ passthrough: true }) res: Respuesta,
  ) {
    const pdf = await this.bitacora.pdf(yo, id, validar(filtroBitacora, q));
    res.header('content-type', 'application/pdf');
    res.header('cache-control', 'no-store');
    res.header('content-disposition', `attachment; filename="bitacora-${id.slice(0, 8)}.pdf"`);
    return pdf;
  }
}
