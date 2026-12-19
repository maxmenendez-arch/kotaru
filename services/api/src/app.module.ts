import { createHmac, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DynamicModule, Global, Module, type Provider, type Type } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { type ConfigLimites, GuardiaLimites, POLITICAS, POLITICAS_LIMITE } from './comun/limites';
import { FiltroErroresDeEntrada, TuberiaIdentificadores } from './comun/entradas';
import { Almacen, Enlaces } from './archivos/almacen';
import { AuditoriaController } from './auditoria/auditoria.controller';
import { AuditoriaServicio } from './auditoria/auditoria.servicio';
import { AsignacionController, OfertasController } from './asignacion/asignacion.controller';
import { AsignacionServicio } from './asignacion/asignacion.servicio';
import type { Entorno } from './config/entorno';
import { Cifrador } from './cripto/cifrado';
import { CatalogoController } from './catalogo/catalogo.controller';
import { ConciliacionController } from './conciliacion/conciliacion.controller';
import { ConciliacionServicio } from './conciliacion/conciliacion.servicio';
import { LiquidacionesController } from './liquidaciones/liquidaciones.controller';
import { LiquidacionesServicio } from './liquidaciones/liquidaciones.servicio';
import { CatalogoServicio } from './catalogo/catalogo.servicio';
import { ConfiguracionController } from './configuracion/configuracion.controller';
import { ConfiguracionServicio } from './configuracion/configuracion.servicio';
import { ALMACEN, CIFRADOR, ENLACES, ENTORNO, FIRMA_TOKENS, NOTIFICADOR, PG_POOL, REDIS } from './db/tokens';
import { GuardiaAcceso } from './identidad/acceso';
import { IdentidadController, YoController } from './identidad/identidad.controller';
import { ContrasenaServicio } from './identidad/contrasena.servicio';
import { BajaServicio } from './identidad/baja.servicio';
import { CopiasServicio } from './copias/copias.servicio';
import { ExportacionServicio } from './identidad/exportacion.servicio';
import { DobleFactorServicio } from './identidad/doble-factor.servicio';
import { AdministradorInicialServicio } from './identidad/administrador-inicial.servicio';
import { IdentidadServicio } from './identidad/identidad.servicio';
import { SesionesServicio } from './identidad/sesiones.servicio';
import { FirmaTokens } from './identidad/tokens';
import { type Notificador, NotificadorSimulado } from './notificaciones/notificador';
import { NotificacionesController } from './notificaciones/notificaciones.controller';
import { NotificacionesServicio } from './notificaciones/notificaciones.servicio';
import { BitacoraController } from './bitacora/bitacora.controller';
import { BitacoraServicio } from './bitacora/bitacora.servicio';
import { ChatController } from './chat/chat.controller';
import { ChatServicio } from './chat/chat.servicio';
import { IncidenciasController } from './incidencias/incidencias.controller';
import { IncidenciasServicio } from './incidencias/incidencias.servicio';
import { CalificacionesServicio } from './incidencias/calificaciones.servicio';
import { EjecucionController } from './ejecucion/ejecucion.controller';
import { EjecucionServicio } from './ejecucion/ejecucion.servicio';
import { SustitucionController } from './sustitucion/sustitucion.controller';
import { SustitucionServicio } from './sustitucion/sustitucion.servicio';
import { InvitacionesController, PacientesController } from './pacientes/pacientes.controller';
import { PacientesServicio } from './pacientes/pacientes.servicio';
import {
  DocumentosController,
  PrestadoresController,
  VerificacionController,
} from './prestadores/prestadores.controller';
import { DisponibilidadServicio } from './prestadores/disponibilidad.servicio';
import { PrestadoresServicio } from './prestadores/prestadores.servicio';
import { SaludController } from './salud/salud.controller';
import { ContabilidadServicio } from './contabilidad/contabilidad.servicio';
import { PagosController } from './pagos/pagos.controller';
import { PersonalController } from './personal/personal.controller';
import { PersonalServicio } from './personal/personal.servicio';
import { PruebaPagoRealController } from './pagos/prueba-real.controller';
import { PROVEEDOR_PRUEBA_REAL, PruebaPagoRealServicio } from './pagos/prueba-real.servicio';
import { PagosServicio } from './pagos/pagos.servicio';
import { PROVEEDOR_PAGO } from './pagos/proveedor';
import { ProveedorPagoSimulado } from './pagos/simulado';
import { ProveedorPagoTropiPay } from './pagos/tropipay';
import { DiagnosticoController } from './diagnostico/diagnostico.controller';
import { EfectivoController } from './efectivo/efectivo.controller';
import { EfectivoServicio } from './efectivo/efectivo.servicio';
import { DiagnosticoServicio } from './diagnostico/diagnostico.servicio';
import { PanelController } from './panel/panel.controller';
import { IndicadoresServicio } from './panel/indicadores.servicio';
import { RetencionServicio } from './panel/retencion.servicio';
import { AccionesRetencionServicio } from './panel/acciones-retencion.servicio';
import { SistemaServicio } from './panel/sistema.servicio';
import { AlertasServicio } from './panel/alertas.servicio';
import { PanelServicio } from './panel/panel.servicio';
import { ReembolsosController } from './reembolsos/reembolsos.controller';
import { ReembolsosServicio } from './reembolsos/reembolsos.servicio';
import { SolicitudesController } from './solicitudes/solicitudes.controller';
import { SolicitudesServicio } from './solicitudes/solicitudes.servicio';
import { registro } from './comun/registro';

/** Todos los controladores de la API (también los recorre el inventario de rutas, F1-39). */
export const CONTROLADORES: Type[] = [
  SaludController,
  PanelController,
  ReembolsosController,
  ConciliacionController,
  LiquidacionesController,
  NotificacionesController,
  IdentidadController,
  YoController,
  ConfiguracionController,
  CatalogoController,
  PacientesController,
  InvitacionesController,
  PrestadoresController,
  VerificacionController,
  DocumentosController,
  SolicitudesController,
  EfectivoController,
  DiagnosticoController,
  PagosController,
  PruebaPagoRealController,
  PersonalController,
  OfertasController,
  AsignacionController,
  SustitucionController,
  EjecucionController,
  BitacoraController,
  ChatController,
  IncidenciasController,
  AuditoriaController,
];

export interface OpcionesModulo {
  notificador?: Notificador;
  /** Solo para pruebas: controladores adicionales. */
  controladoresExtra?: Type[];
  /**
   * Límites de frecuencia (D-71). Por defecto, POLITICAS fuera de pruebas y apagados en pruebas
   * (todas las peticiones de prueba salen de la misma IP); la prueba de límites los pasa a mano.
   */
  limites?: ConfigLimites;
  /** Solo para pruebas: la pasarela de la prueba de cobro real (D-113) con un fetch falso. */
  proveedorPruebaReal?: ProveedorPagoTropiPay | null;
}

const efimera = (entorno: Entorno, que: string) => {
  // Solo en desarrollo y pruebas: leerEntorno exige los secretos en piloto y producción.
  if (entorno.NODE_ENV !== 'test') registro('API').aviso(`AVISO: sin ${que}; uso un valor efímero (solo desarrollo)`);
  return randomBytes(32).toString('hex');
};

export function crearCifrador(entorno: Entorno): Cifrador {
  if (!entorno.E24_CLAVE_DATOS) return new Cifrador(efimera(entorno, 'E24_CLAVE_DATOS'));
  const anteriores = (entorno.E24_CLAVES_DATOS_ANTERIORES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Cifrador(entorno.E24_CLAVE_DATOS, anteriores);
}

/**
 * Monolito modular: cada dominio (identidad, pacientes, prestadores, catálogo, solicitudes,
 * asignación, pagos, bitácora, etc.) se añade como módulo propio. Ver docs/ARQUITECTURA.md.
 * El acceso está cerrado por defecto (GuardiaAcceso): cada endpoint declara quién lo usa.
 */
@Global()
@Module({})
export class AppModule {
  static registrar(entorno: Entorno, pool: Pool, redis?: Redis, opciones: OpcionesModulo = {}): DynamicModule {
    const cifrador = crearCifrador(entorno);
    const secreto = entorno.E24_SECRETO_JWT ?? efimera(entorno, 'E24_SECRETO_JWT');
    const dirArchivos =
      entorno.E24_ARCHIVOS_DIR ??
      (entorno.E24_ENTORNO === 'piloto' || entorno.E24_ENTORNO === 'produccion'
        ? '/opt/e24/archivos'
        : join(tmpdir(), 'e24-archivos'));
    const proveedores: Provider[] = [
      { provide: ENTORNO, useValue: entorno },
      { provide: PG_POOL, useValue: pool },
      { provide: CIFRADOR, useValue: cifrador },
      { provide: FIRMA_TOKENS, useValue: new FirmaTokens(secreto) },
      { provide: ALMACEN, useValue: new Almacen(dirArchivos, cifrador) },
      { provide: ENLACES, useValue: new Enlaces(secreto) },
      {
        provide: PROVEEDOR_PAGO,
        useValue:
          entorno.E24_PAGOS_PROVEEDOR === 'tropipay'
            ? new ProveedorPagoTropiPay({
                entorno: entorno.E24_TROPIPAY_ENTORNO,
                clientId: entorno.E24_TROPIPAY_CLIENT_ID!,
                clientSecret: entorno.E24_TROPIPAY_CLIENT_SECRET!,
              })
            : new ProveedorPagoSimulado(
                pool,
                createHmac('sha256', secreto).update('pasarela-simulada').digest('hex'),
                entorno.E24_URL_PUBLICA,
              ),
      },
      {
        // Prueba de cobro real (D-113): una pasarela aparte, solo para la administración.
        provide: PROVEEDOR_PRUEBA_REAL,
        useValue:
          opciones.proveedorPruebaReal !== undefined
            ? opciones.proveedorPruebaReal
            : entorno.E24_TROPIPAY_PRUEBA_REAL === 'si'
              ? new ProveedorPagoTropiPay({
                  entorno: entorno.E24_TROPIPAY_ENTORNO,
                  clientId: entorno.E24_TROPIPAY_CLIENT_ID!,
                  clientSecret: entorno.E24_TROPIPAY_CLIENT_SECRET!,
                })
              : null,
      },
      { provide: NOTIFICADOR, useValue: opciones.notificador ?? new NotificadorSimulado(entorno.NODE_ENV === 'test') },
      ...(redis ? [{ provide: REDIS, useValue: redis }] : []),
    ];
    const servicios = [
      IdentidadServicio,
      SesionesServicio,
      DobleFactorServicio,
      AdministradorInicialServicio,
      ContrasenaServicio,
      ExportacionServicio,
      BajaServicio,
      CopiasServicio,
      ConfiguracionServicio,
      CatalogoServicio,
      PacientesServicio,
      PrestadoresServicio,
      DisponibilidadServicio,
      SolicitudesServicio,
      AsignacionServicio,
      DiagnosticoServicio,
      PagosServicio,
      PruebaPagoRealServicio,
      PersonalServicio,
      ContabilidadServicio,
      EfectivoServicio,
      PanelServicio,
      AlertasServicio,
      IndicadoresServicio,
      RetencionServicio,
      AccionesRetencionServicio,
      SistemaServicio,
      ReembolsosServicio,
      ConciliacionServicio,
      LiquidacionesServicio,
      NotificacionesServicio,
      SustitucionServicio,
      EjecucionServicio,
      BitacoraServicio,
      ChatServicio,
      IncidenciasServicio,
      CalificacionesServicio,
      AuditoriaServicio,
    ];
    return {
      module: AppModule,
      controllers: [...CONTROLADORES, ...(opciones.controladoresExtra ?? [])],
      providers: [
        ...proveedores,
        ...servicios,
        {
          provide: POLITICAS_LIMITE,
          useValue: opciones.limites !== undefined ? opciones.limites : entorno.NODE_ENV === 'test' ? null : POLITICAS,
        },
        // En este orden: primero quién llama, después cuánto llama.
        { provide: APP_GUARD, useClass: GuardiaAcceso },
        { provide: APP_GUARD, useClass: GuardiaLimites },
        // Entradas mal formadas: 400 y no 500 (F1-38).
        { provide: APP_PIPE, useClass: TuberiaIdentificadores },
        { provide: APP_FILTER, useClass: FiltroErroresDeEntrada },
      ],
      exports: [...proveedores.map((p) => (p as { provide: symbol }).provide), ...servicios],
    };
  }
}
