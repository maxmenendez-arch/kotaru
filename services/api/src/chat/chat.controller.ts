import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { ChatServicio, filtroChat, filtroIntentos, mensajeChat } from './chat.servicio';

const PARTICIPANTES = ['cliente', 'prestador', 'coordinador', 'soporte', 'administrador'] as const;

/** Chat por turno con filtro anti-contacto (F1-27) y dirección del paciente con plazo. */
@ApiTags('chat')
@ApiBearerAuth()
@Controller()
export class ChatController {
  constructor(private readonly chat: ChatServicio) {}

  @Get('turnos/:id/chat')
  @Roles(...PARTICIPANTES)
  listar(@Yo() yo: Identidad, @Param('id') id: string, @Query() q: unknown) {
    return this.chat.listar(yo, id, validar(filtroChat, q));
  }

  /** Envía un mensaje. Teléfonos, emails y frases de contacto externo se ocultan con un aviso. */
  @Post('turnos/:id/chat')
  @Roles(...PARTICIPANTES)
  enviar(@Yo() yo: Identidad, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.chat.enviar(yo, id, validar(mensajeChat, cuerpo));
  }

  /** Intentos de contacto externo con el original (evidencia). No hay sanción automática. */
  @Get('chat/intentos')
  @Roles('coordinador', 'soporte', 'administrador')
  intentos(@Yo() yo: Identidad, @Query() q: unknown) {
    return this.chat.intentos(yo, validar(filtroIntentos, q));
  }

  /** Dirección del paciente: solo el prestador del turno, desde la asignación hasta 24 h después. */
  @Get('prestadores/yo/turnos/:id/direccion')
  @Roles('prestador')
  direccion(@Yo() yo: Identidad, @Param('id') id: string) {
    return this.chat.direccion(yo, id);
  }
}
