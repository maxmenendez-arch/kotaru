import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LimiteFrecuencia } from '../comun/limites';
import { validar } from '../comun/validar';
import { Publico, Roles, Yo } from '../identidad/acceso';
import type { Identidad } from '../identidad/tokens';
import { PruebaPagoRealServicio, nuevaPrueba } from './prueba-real.servicio';

/** Prueba de cobro real con TropiPay (D-113): solo la administración, de 1 a 5 USD. */
@ApiTags('pagos')
@Controller()
export class PruebaPagoRealController {
  constructor(private readonly pruebas: PruebaPagoRealServicio) {}

  @Get('panel/prueba-pago-real')
  @ApiBearerAuth()
  @Roles('administrador')
  resumen() {
    return this.pruebas.resumen();
  }

  @Post('panel/prueba-pago-real')
  @ApiBearerAuth()
  @Roles('administrador')
  @LimiteFrecuencia('pagos')
  crear(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.pruebas.crear(yo, validar(nuevaPrueba, cuerpo));
  }

  @Post('panel/prueba-pago-real/:id/comprobar')
  @ApiBearerAuth()
  @Roles('administrador')
  @HttpCode(200)
  comprobar(@Param('id') id: string) {
    return this.pruebas.comprobar(id);
  }

  /** Notificación firmada de TropiPay para un enlace de prueba. */
  @Post('pagos/prueba-real/notificacion')
  @LimiteFrecuencia('notificacion_pago')
  @HttpCode(200)
  @Publico()
  notificacion(@Body() cuerpo: unknown) {
    return this.pruebas.notificacion(cuerpo);
  }
}
