import { Body, Controller, Get, HttpCode, Ip, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { validar } from '../comun/validar';
import { Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { PersonalServicio, cambioRol } from './personal.servicio';

/** Personal del panel (D-118): quién tiene qué rol, y darlo o quitarlo. Solo la administración. */
@ApiTags('personal')
@ApiBearerAuth()
@Controller('personal')
export class PersonalController {
  constructor(private readonly personal: PersonalServicio) {}

  @Get()
  @Roles('administrador')
  listar() {
    return this.personal.listar();
  }

  @Post('roles')
  @Roles('administrador')
  @HttpCode(200)
  cambiar(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.personal.cambiar(yo, validar(cambioRol, cuerpo), ip);
  }
}
