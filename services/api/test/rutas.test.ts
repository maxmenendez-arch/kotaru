import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { CONTROLADORES } from '../src/app.module';
import {
  inventarioRutas,
  necesitaPertenencia,
  soloPersonal,
  textoAcceso,
  type RutaInventario,
} from '../src/identidad/inventario';

const rutas = inventarioRutas(CONTROLADORES);
const clave = (r: RutaInventario) => `${r.metodo} ${r.ruta}`;

/**
 * Rutas públicas revisadas una a una (F1-39, ASVS V4). Añadir una ruta pública hace fallar
 * esta prueba hasta que alguien la revise y la apunte aquí con su motivo.
 */
const PUBLICAS: Record<string, string> = {
  'POST /auth/codigo': 'pide el código de un solo uso; límite por IP y destino (D-71)',
  'POST /auth/entrar': 'entrar con contraseña; límite de acceso',
  'POST /auth/renovar': 'el token de renovación es la credencial',
  'POST /auth/salir': 'revoca el token de renovación que trae',
  'POST /auth/verificar': 'comprueba el código de un solo uso; límite de acceso',
  'GET /catalogo': 'catálogo autorizado activo, sin datos personales',
  'GET /configuracion/publica': 'solo las claves marcadas como públicas',
  'POST /diagnostico': 'informe técnico de la página /diagnostico, validado con zod y limitado por hora',
  'GET /documentos/:id/archivo': 'enlace firmado de 5 minutos (la firma es la credencial)',
  'POST /pagos/notificacion/:proveedor': 'aviso de la pasarela con firma comprobada',
  'GET /pagos/simulado/:idExterno': 'pasarela simulada: 403 con TropiPay o en producción',
  'POST /pagos/simulado/:idExterno/:resultado': 'pasarela simulada: 403 con TropiPay o en producción',
  'GET /salud': 'estado y versión, sin datos',
  'POST /solicitudes/cotizar': 'precio de un servicio del catálogo, sin datos personales',
};

/** Prefijos solo para el personal (con doble factor): ninguna ruta debajo admite cliente, observador ni prestador. */
const PREFIJOS_PERSONAL = [
  '/auditoria',
  '/calificaciones/revision',
  '/chat/intentos',
  '/conciliaciones',
  '/efectivo',
  '/notificaciones',
  '/panel',
  '/reembolsos',
  '/sustituciones',
  '/verificacion',
];

/**
 * Rutas con identificador abiertas a clientes, observadores o prestadores: cada una debe
 * comprobar en la API que el recurso es de quien llama (o de su familia, o un turno suyo).
 * Una ruta nueva de este tipo hace fallar la prueba hasta revisarla y apuntarla aquí.
 */
const CON_PERTENENCIA = [
  'DELETE /prestadores/yo/disponibilidad/excepciones/:id',
  'GET /incidencias/:id',
  'GET /liquidaciones/:id/comprobante',
  'GET /pacientes/:id',
  'GET /pacientes/:id/bitacora',
  'GET /pacientes/:id/bitacora/pdf',
  'GET /pagos/:id',
  'GET /prestadores/yo/turnos/:id/direccion',
  'GET /solicitudes/:id',
  'GET /turnos/:id/calificacion',
  'GET /turnos/:id/chat',
  'GET /turnos/:id/codigo-checkin',
  'GET /turnos/:id/efectivo',
  'GET /turnos/:id/propina',
  'POST /invitaciones/:id/aceptar',
  'POST /ofertas/:id/aceptar',
  'POST /ofertas/:id/rechazar',
  'POST /ofertas/plan/:solicitudId/aceptar',
  'POST /pacientes/:id/familiares',
  'POST /prestadores/yo/horas-extra/:id/responder',
  'POST /prestadores/yo/turnos/:id/cancelar',
  'POST /prestadores/yo/turnos/:id/checkin',
  'POST /prestadores/yo/turnos/:id/checkout',
  'POST /prestadores/yo/turnos/:id/confirmar',
  'POST /solicitudes/:id/cancelar',
  'POST /solicitudes/:id/confirmar',
  'POST /solicitudes/:id/pago',
  'POST /turnos/:id/calificacion',
  'POST /turnos/:id/chat',
  'POST /turnos/:id/confirmar-checkout',
  'POST /turnos/:id/efectivo',
  'POST /turnos/:id/efectivo/respuesta',
  'POST /turnos/:id/horas-extra',
  'POST /turnos/:id/incidencias',
  'POST /turnos/:id/propina',
  'POST /turnos/:id/sos',
  'PUT /pacientes/:id',
];

describe('inventario de rutas y control de acceso (F1-39, ASVS V4)', () => {
  it('recorre todos los controladores y no repite método y ruta', () => {
    expect(rutas.length).toBeGreaterThan(100);
    const claves = rutas.map(clave);
    expect(claves.filter((c, i) => claves.indexOf(c) !== i)).toEqual([]);
    expect(new Set(rutas.map((r) => r.controlador)).size).toBe(CONTROLADORES.length);
  });

  it('todas las rutas declaran quién las usa (la guardia rechaza las que no)', () => {
    expect(rutas.filter((r) => !r.acceso).map(clave)).toEqual([]);
    expect(rutas.filter((r) => r.acceso?.tipo === 'roles' && r.acceso.roles.length === 0).map(clave)).toEqual([]);
  });

  it('las rutas públicas son exactamente las revisadas', () => {
    const publicas = rutas.filter((r) => r.acceso?.tipo === 'publico').map(clave);
    expect(publicas.sort()).toEqual(Object.keys(PUBLICAS).sort());
  });

  it('lo del personal no admite cuentas de clientes, observadores ni prestadores', () => {
    const bajoPrefijo = rutas.filter((r) => PREFIJOS_PERSONAL.some((p) => r.ruta === p || r.ruta.startsWith(`${p}/`)));
    expect(bajoPrefijo.length).toBeGreaterThan(15);
    expect(
      bajoPrefijo.filter((r) => !soloPersonal(r.acceso)).map((r) => `${clave(r)} → ${textoAcceso(r.acceso)}`),
    ).toEqual([]);
    // Cambiar el catálogo, la configuración o el estado de un prestador, o asignar y transicionar, también.
    const escriturasPersonal = rutas.filter(
      (r) =>
        r.metodo !== 'GET' &&
        /^\/(catalogo\/|configuracion\/|prestadores\/:id|turnos\/:id\/(asignar|no-presentado)|solicitudes\/:id\/transicion|liquidaciones$|incidencias\/:id\/)/.test(
          r.ruta,
        ),
    );
    expect(escriturasPersonal.length).toBeGreaterThan(8);
    expect(escriturasPersonal.filter((r) => !soloPersonal(r.acceso)).map(clave)).toEqual([]);
  });

  it('las rutas con identificador abiertas a cuentas normales son exactamente las revisadas', () => {
    expect(rutas.filter(necesitaPertenencia).map(clave).sort()).toEqual([...CON_PERTENENCIA].sort());
  });

  it('textos del acceso', () => {
    expect(textoAcceso(undefined)).toBe('SIN DECLARAR');
    expect(textoAcceso({ tipo: 'publico' })).toBe('público');
    expect(textoAcceso({ tipo: 'autenticado' })).toBe('con sesión');
    expect(textoAcceso({ tipo: 'roles', roles: ['cliente', 'coordinador'] })).toBe('cliente, coordinador');
    expect(soloPersonal({ tipo: 'roles', roles: ['coordinador', 'finanzas'] })).toBe(true);
    expect(soloPersonal({ tipo: 'roles', roles: ['coordinador', 'prestador'] })).toBe(false);
    expect(soloPersonal({ tipo: 'autenticado' })).toBe(false);
  });
});
