import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  'POST /pagos/prueba-real/notificacion':
    'aviso de TropiPay para la prueba de cobro real (D-113): firma comprobada y confirmación por su API; 403 si la prueba está apagada',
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
 *
 * El valor es el archivo de pruebas que demuestra que otra cuenta (otro cliente, otra
 * prestadora, un observador sin vínculo) recibe 403 o 404: lleva el comentario
 * `// pertenencia: <método> <ruta>` justo encima de esa comprobación (F1-39, parte 3b).
 */
const CON_PERTENENCIA: Record<string, string> = {
  'DELETE /prestadores/yo/disponibilidad/excepciones/:id': 'disponibilidad.test.ts',
  'GET /incidencias/:id': 'incidencias.test.ts',
  'GET /liquidaciones/:id/comprobante': 'ganancias.test.ts',
  'GET /pacientes/:id': 'pacientes.test.ts',
  'GET /pacientes/:id/bitacora': 'bitacora.test.ts',
  'GET /pacientes/:id/bitacora/pdf': 'bitacora.test.ts',
  'GET /pagos/:id': 'pagos.test.ts',
  'GET /prestadores/yo/turnos/:id/direccion': 'chat.test.ts',
  'GET /solicitudes/:id': 'solicitudes.test.ts',
  'GET /turnos/:id/calificacion': 'incidencias.test.ts',
  'GET /turnos/:id/chat': 'chat.test.ts',
  'GET /turnos/:id/codigo-checkin': 'ejecucion.test.ts',
  'GET /turnos/:id/efectivo': 'efectivo.test.ts',
  'GET /turnos/:id/propina': 'recorrido-cliente.test.ts',
  'POST /invitaciones/:id/aceptar': 'pacientes.test.ts',
  'POST /ofertas/:id/aceptar': 'asignacion.test.ts',
  'POST /ofertas/:id/rechazar': 'asignacion.test.ts',
  'POST /ofertas/plan/:solicitudId/aceptar': 'planes.test.ts',
  'POST /pacientes/:id/familiares': 'pacientes.test.ts',
  'POST /prestadores/yo/horas-extra/:id/responder': 'ejecucion.test.ts',
  'POST /prestadores/yo/turnos/:id/cancelar': 'sustitucion.test.ts',
  'POST /prestadores/yo/turnos/:id/checkin': 'ejecucion.test.ts',
  'POST /prestadores/yo/turnos/:id/checkout': 'ejecucion.test.ts',
  'POST /prestadores/yo/turnos/:id/confirmar': 'sustitucion.test.ts',
  'POST /solicitudes/:id/cancelar': 'pagos.test.ts',
  'POST /solicitudes/:id/confirmar': 'pagos.test.ts',
  'POST /solicitudes/:id/pago': 'pagos.test.ts',
  'POST /turnos/:id/calificacion': 'incidencias.test.ts',
  'POST /turnos/:id/chat': 'chat.test.ts',
  'POST /turnos/:id/confirmar-checkout': 'ejecucion.test.ts',
  'POST /turnos/:id/efectivo': 'efectivo.test.ts',
  'POST /turnos/:id/efectivo/respuesta': 'efectivo.test.ts',
  'POST /turnos/:id/horas-extra': 'ejecucion.test.ts',
  'POST /turnos/:id/incidencias': 'incidencias.test.ts',
  'POST /turnos/:id/propina': 'recorrido-cliente.test.ts',
  'POST /turnos/:id/sos': 'incidencias.test.ts',
  'PUT /pacientes/:id': 'pacientes.test.ts',
};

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
    expect(rutas.filter(necesitaPertenencia).map(clave).sort()).toEqual(Object.keys(CON_PERTENENCIA).sort());
  });

  it('cada ruta con pertenencia apunta a la prueba que rechaza a otra cuenta (403 o 404)', () => {
    const sinPrueba: string[] = [];
    for (const [ruta, archivo] of Object.entries(CON_PERTENENCIA)) {
      const camino = join(__dirname, archivo);
      if (!existsSync(camino)) {
        sinPrueba.push(`${ruta} → ${archivo} no existe`);
        continue;
      }
      const lineas = readFileSync(camino, 'utf8').split('\n');
      const i = lineas.findIndex((l) => l.trim() === `// pertenencia: ${ruta}`);
      if (i < 0 || !/\b40[34]\b/.test(lineas.slice(i + 1, i + 5).join('\n'))) {
        sinPrueba.push(`${ruta} → ${archivo} sin «// pertenencia» encima de un 403 o 404`);
      }
    }
    expect(sinPrueba).toEqual([]);
    // Y cada etiqueta de las pruebas corresponde a una ruta de la lista (sin restos de rutas borradas).
    const etiquetas = new Set(Object.values(CON_PERTENENCIA));
    const sobrantes: string[] = [];
    for (const archivo of etiquetas) {
      for (const m of readFileSync(join(__dirname, archivo), 'utf8').matchAll(/^\s*\/\/ pertenencia: (.+)$/gm)) {
        if (CON_PERTENENCIA[m[1]!.trim()] !== archivo) sobrantes.push(`${archivo}: ${m[1]}`);
      }
    }
    expect(sobrantes).toEqual([]);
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
