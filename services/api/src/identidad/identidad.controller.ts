import { Body, Controller, Delete, Get, Header, HttpCode, Ip, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, type ApiBodyOptions, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { validar } from '../comun/validar';
import { Autenticado, Publico, Yo } from './acceso';
import { AdministradorInicialServicio, codigoAltaAdmin } from './administrador-inicial.servicio';
import { BajaServicio, pedirBaja } from './baja.servicio';
import { ContrasenaServicio, entrarConContrasena, fijarContrasena } from './contrasena.servicio';
import { DobleFactorServicio } from './doble-factor.servicio';
import { ExportacionServicio } from './exportacion.servicio';
import { IdentidadServicio } from './identidad.servicio';
import { SesionesServicio } from './sesiones.servicio';
import { type Identidad, ROLES_PERSONAL } from './tokens';
import { LimiteFrecuencia } from '../comun/limites';

const pedirCodigo = z.object({
  destino: z.string().min(3).max(254),
  idioma: z.enum(['es-CU', 'en']).optional(),
});

const verificar = z.object({
  destino: z.string().min(3).max(254),
  codigo: z.string().regex(/^\d{6}$/),
});

const conRenovacion = z.object({ renovacion: z.string().min(20).max(200) });
const conCodigo2fa = z.object({ codigo: z.string().trim().min(6).max(20) });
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
    private readonly dobleFactor: DobleFactorServicio,
    private readonly contrasena: ContrasenaServicio,
    private readonly administradorInicial: AdministradorInicialServicio,
  ) {}

  /** Envía un código de un solo uso por SMS (teléfono) o email. Misma respuesta exista o no la cuenta. */
  @Post('codigo')
  @LimiteFrecuencia('codigo')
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
    // codigoDemo solo existe para direcciones de demostración fuera de producción (D-32); vistaPrevia
    // dice que ningún código sale de verdad, para avisar a quien usó otro destino (D-114).
    return {
      enviado: true,
      canal: r.canal,
      expiraEnSegundos: r.expiraEnSegundos,
      codigoDemo: r.codigoDemo,
      vistaPrevia: r.vistaPrevia,
    };
  }

  /** Comprueba el código, crea la cuenta de cliente la primera vez y abre sesión (acceso 15 min + renovación rotativa). */
  @Post('verificar')
  @LimiteFrecuencia('acceso')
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
    // El personal recibe una sesión sin doble factor: sirve para configurarlo o completarlo
    // en /auth/2fa, pero sus roles del panel no funcionan hasta entonces.
    const personal = r.usuario.roles.some((rol) => ROLES_PERSONAL.includes(rol));
    return {
      ...r,
      requiere2fa: personal,
      tiene2fa: personal ? await this.dobleFactor.configurado(r.usuario.id) : false,
      ...(await this.sesiones.abrir(r.usuario.id, r.usuario.roles)),
    };
  }

  /**
   * Entrar con teléfono o email y contraseña (opcional, ver /yo/contrasena). Misma respuesta que
   * /auth/verificar: el personal sigue necesitando /auth/2fa para usar sus roles.
   */
  @Post('entrar')
  @LimiteFrecuencia('acceso')
  @HttpCode(200)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['identificador', 'contrasena'],
      properties: { identificador: { type: 'string' }, contrasena: { type: 'string', format: 'password' } },
    },
  })
  async entrar(@Body() cuerpo: unknown) {
    const { identificador, contrasena } = validar(entrarConContrasena, cuerpo);
    const usuario = await this.contrasena.entrar(identificador, contrasena);
    const personal = usuario.roles.some((rol) => ROLES_PERSONAL.includes(rol));
    return {
      usuario,
      nuevo: false,
      requiere2fa: personal,
      tiene2fa: personal ? await this.dobleFactor.configurado(usuario.id) : false,
      ...(await this.sesiones.abrir(usuario.id, usuario.roles)),
    };
  }

  /** Segundo paso del personal: código TOTP o de recuperación → sesión con doble factor (12 h). */
  @Post('2fa')
  @LimiteFrecuencia('acceso')
  @HttpCode(200)
  @Autenticado()
  @ApiBearerAuth()
  @ApiBody({ schema: { type: 'object', required: ['codigo'], properties: { codigo: { type: 'string' } } } })
  async segundoFactor(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.dobleFactor.verificar(yo, validar(conCodigo2fa, cuerpo).codigo);
  }

  /**
   * Alta de la primera cuenta de administración (D-96): con el código de un solo uso que la API escribe en
   * su registro mientras no hay ningún administrador. La cuenta de la sesión recibe el rol y una sesión
   * nueva sin doble factor, que solo sirve para configurarlo.
   */
  @Post('administrador-inicial')
  @LimiteFrecuencia('acceso')
  @HttpCode(200)
  @Autenticado()
  @ApiBearerAuth()
  @ApiBody({ schema: { type: 'object', required: ['codigo'], properties: { codigo: { type: 'string' } } } })
  async administrador(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.administradorInicial.canjear(yo, validar(codigoAltaAdmin, cuerpo), ip);
  }

  /** Cambia el token de renovación por uno nuevo y un acceso nuevo. Reutilizar uno gastado revoca la sesión. */
  @Post('renovar')
  @LimiteFrecuencia('acceso')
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
  constructor(
    private readonly dobleFactor: DobleFactorServicio,
    private readonly contrasena: ContrasenaServicio,
    private readonly exportacion: ExportacionServicio,
    private readonly baja: BajaServicio,
  ) {}

  /** Descarga en JSON todos los datos propios de la cuenta (A-11, D-78). Queda en la auditoría. */
  @Get('datos')
  @LimiteFrecuencia('exportacion')
  @Header('Content-Disposition', 'attachment; filename="enfermera24-mis-datos.json"')
  @Autenticado()
  exportarDatos(@Yo() yo: Identidad, @Ip() ip: string) {
    return this.exportacion.exportar(yo, ip);
  }

  /**
   * Da de baja la cuenta y borra o seudonimiza sus datos personales (A-11, D-79). Se confirma con
   * la contraseña o con un código (/auth/codigo) a un teléfono o email propio. 409 con los motivos
   * si quedan turnos, pagos, efectivo, créditos o saldos pendientes; el personal no (403).
   * Alcance y plazos de conservación: pendiente de validación legal.
   */
  @Post('baja')
  @LimiteFrecuencia('acceso')
  @HttpCode(200)
  @Autenticado()
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        contrasena: { type: 'string', format: 'password' },
        destino: { type: 'string' },
        codigo: { type: 'string', example: '123456' },
      },
    },
  })
  darDeBaja(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.baja.darDeBaja(yo, validar(pedirBaja, cuerpo), ip);
  }

  /** Fija o cambia la contraseña: pida antes un código (/auth/codigo) a su propio teléfono o email. */
  @Post('contrasena')
  @LimiteFrecuencia('acceso')
  @HttpCode(200)
  @Autenticado()
  fijarContrasena(@Yo() yo: Identidad, @Body() cuerpo: unknown, @Ip() ip: string) {
    return this.contrasena.fijar(yo, validar(fijarContrasena, cuerpo), ip);
  }

  /** Quita la contraseña: vuelve a entrar solo con código de un solo uso. */
  @Delete('contrasena')
  @HttpCode(200)
  @Autenticado()
  quitarContrasena(@Yo() yo: Identidad, @Ip() ip: string) {
    return this.contrasena.quitar(yo, ip);
  }

  /** Empieza a configurar el doble factor: secreto y dirección otpauth:// para el QR. */
  @Post('2fa/iniciar')
  @HttpCode(200)
  @Autenticado()
  iniciar2fa(@Yo() yo: Identidad) {
    return this.dobleFactor.iniciar(yo);
  }

  /** Confirma con el primer código: activa el 2FA y devuelve los códigos de recuperación (solo esta vez). */
  @Post('2fa/confirmar')
  @LimiteFrecuencia('acceso')
  @HttpCode(200)
  @Autenticado()
  confirmar2fa(@Yo() yo: Identidad, @Body() cuerpo: unknown) {
    return this.dobleFactor.confirmar(yo, validar(conCodigo2fa, cuerpo).codigo);
  }

  /** Quién soy: identidad del token (sin datos personales). */
  @Get()
  @Autenticado()
  yo(@Yo() yo: Identidad) {
    return { usuarioId: yo.usuarioId, roles: yo.roles, mfa: yo.mfa };
  }
}
