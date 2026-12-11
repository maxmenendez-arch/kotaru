import { Body, Controller, Get, Ip, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Publico, Roles } from '../identidad/acceso';
import { DiagnosticoServicio, informeDiagnostico } from './diagnostico.servicio';

@ApiTags('diagnostico')
@Controller('diagnostico')
export class DiagnosticoController {
  constructor(private readonly diagnostico: DiagnosticoServicio) {}

  /** Lo envía la página /diagnostico al terminar. Público (la página es privada), limitado por hora. */
  @Post()
  @Publico()
  guardar(@Body() cuerpo: unknown, @Ip() ip: string) {
    return this.diagnostico.guardar(validar(informeDiagnostico, cuerpo), ip);
  }

  /** Resultados en JSON para el panel. */
  @Get()
  @Roles('administrador', 'coordinador', 'soporte')
  listar() {
    return this.diagnostico.listar();
  }
}
