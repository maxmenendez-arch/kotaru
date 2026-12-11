import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { LiquidacionesServicio, ROLES_LIQUIDAN } from './liquidaciones.servicio';

interface Respuesta {
  header(nombre: string, valor: string): unknown;
}

/** Liquidación semanal asistida y comprobantes en PDF. */
@ApiTags('liquidaciones')
@ApiBearerAuth()
@Controller('liquidaciones')
export class LiquidacionesController {
  constructor(private readonly liquidaciones: LiquidacionesServicio) {}

  /** Lo que se pagaría esta semana a cada prestador. */
  @Get('propuesta')
  @Roles(...ROLES_LIQUIDAN)
  propuesta() {
    return this.liquidaciones.propuesta();
  }

  @Post()
  @HttpCode(200)
  @Roles(...ROLES_LIQUIDAN)
  ejecutar(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    const { prestadorId } = validar(z.object({ prestadorId: z.uuid() }), cuerpo);
    return this.liquidaciones.ejecutar(yo, prestadorId);
  }

  /** Certificado de ingresos del año (PDF): el propio prestador, o finanzas con `prestadorId`. */
  @Get('certificado')
  @Roles(...ROLES_LIQUIDAN, 'prestador')
  async certificado(@Yo() yo: Identidad, @Query() q: unknown, @Res({ passthrough: true }) res: Respuesta) {
    const f = validar(
      z.object({
        anio: z.coerce.number().int().min(2025).max(2100),
        prestadorId: z.uuid().optional(),
        idioma: z.enum(['es', 'en']).default('es'),
      }),
      q,
    );
    const pdf = await this.liquidaciones.certificado(yo, f.prestadorId, f.anio, f.idioma);
    res.header('content-type', 'application/pdf');
    res.header('cache-control', 'no-store');
    res.header('content-disposition', `attachment; filename="certificado-ingresos-${f.anio}.pdf"`);
    return pdf;
  }

  /** PDF del comprobante: finanzas, administración o el propio prestador. */
  @Get(':id/comprobante')
  @Roles(...ROLES_LIQUIDAN, 'prestador')
  async comprobante(
    @Yo() yo: Identidad,
    @Param('id') id: string,
    @Query('idioma') idioma: string | undefined,
    @Res({ passthrough: true }) res: Respuesta,
  ) {
    const pdf = await this.liquidaciones.comprobante(yo, id, idioma === 'en' ? 'en' : 'es');
    res.header('content-type', 'application/pdf');
    res.header('cache-control', 'no-store');
    res.header('content-disposition', `attachment; filename="comprobante-${id.slice(0, 8)}.pdf"`);
    return pdf;
  }
}
