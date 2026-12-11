import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, type ApiBodyOptions, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Autenticado, Publico, Yo } from './acceso';
import { IdentidadServicio } from './identidad.servicio';
import { SesionesServicio } from './sesiones.servicio';
import type { Identidad } from './tokens';

const pedirCodigo = z.object({
  destino: z.string().min(3).max(254),
  idioma: z.enum(['es-CU', 'en']).optional(),
});

const verificar = z.object({
  destino: z.string().min(3).max(254),
  codigo: z.string().regex(/^\d{6}$/),
});

const conRenovacion = z.object({ renovacion: z.string().min(20).max(200) });
const esquemaRenovacion: ApiBodyOptions = {
  schema: { type: 'object', required: ['renovacion'], properties: { renovacion: { type: 'string' } } },
};

@ApiTags('identidad')
@Publico()
@Controller('auth')
export class IdentidadController {
  constructor(
    private readonly identidad: IdentidadServicio,
    private readonly sesiones: SesionesServicio,
  ) {}

  /** Envía un código de un solo uso por SMS (teléfono) o email. Misma respuesta exista o no la cuenta. */
  @Post('codigo')
  @HttpCode(202)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['destino'],
      properties: {
        destino: { type: 'string', example: '+53 5 123 4567' },
        idioma: { type: 'string', enum: ['es-CU', 'en'] },
      },
    },
  })
  async pedir(@Body() cuerpo: unknown) {
    const { destino, idioma } = validar(pedirCodigo, cuerpo);
    const r = await this.identidad.solicitarCodigo(destino, idioma);
    return { enviado: true, canal: r.canal, expiraEnSegundos: r.expiraEnSegundos };
  }

  /** Comprueba el código, crea la cuenta de cliente la primera vez y abre sesión (acceso 15 min + renovación rotativa). */
  @Post('verificar')
  @HttpCode(200)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['destino', 'codigo'],
      properties: { destino: { type: 'string' }, codigo: { type: 'string', example: '123456' } },
    },
  })
  async verificar(@Body() cuerpo: unknown) {
    const { destino, codigo } = validar(verificar, cuerpo);
    const r = await this.identidad.verificarCodigo(destino, codigo);
    return { ...r, ...(await this.sesiones.abrir(r.usuario.id, r.usuario.roles)) };
  }

  /** Cambia el token de renovación por uno nuevo y un acceso nuevo. Reutilizar uno gastado revoca la sesión. */
  @Post('renovar')
  @HttpCode(200)
  @ApiBody(esquemaRenovacion)
  async renovar(@Body() cuerpo: unknown) {
    const { renovacion } = validar(conRenovacion, cuerpo);
    return this.sesiones.renovar(renovacion);
  }

  @Post('salir')
  @HttpCode(204)
  @ApiBody(esquemaRenovacion)
  async salir(@Body() cuerpo: unknown): Promise<void> {
    const { renovacion } = validar(conRenovacion, cuerpo);
    await this.sesiones.cerrar(renovacion);
  }
}

@ApiTags('identidad')
@ApiBearerAuth()
@Controller('yo')
export class YoController {
  /** Quién soy: identidad del token (sin datos personales). */
  @Get()
  @Autenticado()
  yo(@Yo() yo: Identidad) {
    return { usuarioId: yo.usuarioId, roles: yo.roles };
  }
}
