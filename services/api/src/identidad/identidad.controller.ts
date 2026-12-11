import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { IdentidadServicio } from './identidad.servicio';

const pedirCodigo = z.object({
  destino: z.string().min(3).max(254),
  idioma: z.enum(['es-CU', 'en']).optional(),
});

const verificar = z.object({
  destino: z.string().min(3).max(254),
  codigo: z.string().regex(/^\d{6}$/),
});

@ApiTags('identidad')
@Controller('auth')
export class IdentidadController {
  constructor(private readonly identidad: IdentidadServicio) {}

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

  /** Comprueba el código. Crea la cuenta de cliente la primera vez. (Los tokens llegan en F1-02.) */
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
    return this.identidad.verificarCodigo(destino, codigo);
  }
}
