import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { vigilarConexiones } from '../src/comun/conexiones';
import {
  RegistroNest,
  capturarRegistro,
  claveOculta,
  limpiarCampos,
  limpiarTexto,
  registro,
} from '../src/comun/registro';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

describe('registro estructurado: limpieza', () => {
  it('enmascara teléfonos, emails, tokens, URL de conexión y campos cifrados', () => {
    const t = limpiarTexto(
      'tel +53 5 123 4567, 51234567 y 5351234567; ana.perez@ejemplo.cu; postgres://e24:clave@db:5432/e24; ' +
        'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc; e24c1.QUJD.REVG; ' +
        'a'.repeat(44),
    );
    for (const dato of ['123 4567', '51234567', '5351234567', 'ana.perez', 'clave@db', 'eyJ', 'QUJD', 'a'.repeat(44)])
      expect(t).not.toContain(dato);
    expect(t).toContain('+53••••67');
    expect(t).toContain('a••••@ejemplo.cu');
    expect(t).toContain('postgres://…');
    expect(t).toContain('Bearer [token]');
    expect(t).toContain('[cifrado]');
  });

  it('respeta versiones, fechas, identificadores y cifras cortas', () => {
    for (const texto of [
      'API 20261212-1238-fd9ceb4 (piloto) escuchando en :3000',
      'worker 20261212-1238-fd9ceb4 en marcha',
      'copia e24-2026-12-12.copia: 50 tablas, 61 filas, 7252 bytes, restauración ok',
      'conciliación 2026-12-11: 3 pago(s), 0 diferencia(s)',
      'turno 3f2a9c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
    ])
      expect(limpiarTexto(texto)).toBe(texto);
    expect(limpiarTexto('una\nlínea\n\ncon saltos')).toBe('una línea con saltos');
    expect(limpiarTexto('x'.repeat(30).split('').join(' ').repeat(40)).length).toBeLessThanOrEqual(500);
  });

  it('oculta los campos con nombre de dato personal o secreto, también anidados', () => {
    for (const clave of [
      'telefono',
      'Teléfono',
      'email',
      'nombre_completo',
      'direccion',
      'lugar_cifrado',
      'alergias',
      'codigo',
      'contrasena_hash',
      'Authorization',
      'ip',
    ])
      expect(claveOculta(clave)).toBe(true);
    for (const clave of ['ruta', 'estado', 'ms', 'metodo', 'turno', 'incidencia', 'fallidas'])
      expect(claveOculta(clave)).toBe(false);
    expect(
      limpiarCampos({
        telefono: '+5351234567',
        nombreCompleto: 'Caridad Pérez',
        estado: 200,
        ok: true,
        ruta: '/api/v1/pacientes/:id',
        motivo: 'llamar al +5351234567',
        anidado: { email: 'a@b.cu', n: 2 },
        lista: ['+5351234567', 3],
        fecha: new Date('2026-12-12T00:00:00Z'),
        nada: undefined,
      }),
    ).toEqual({
      telefono: '[oculto]',
      nombreCompleto: '[oculto]',
      estado: 200,
      ok: true,
      ruta: '/api/v1/pacientes/:id',
      motivo: 'llamar al +53••••67',
      anidado: { email: '[oculto]', n: 2 },
      lista: ['+53••••67', 3],
      fecha: '2026-12-12T00:00:00.000Z',
    });
  });

  it('cada línea es un JSON con hora, nivel, origen y mensaje; las alertas empiezan por «ALERTA»', () => {
    const c = capturarRegistro();
    try {
      const log = registro('worker');
      log.info('worker 20261212-1238-fd9ceb4 en marcha');
      log.alerta('notificaciones: 2 aviso(s) sin entregar tras los reintentos', { fallidas: 2 });
      new RegistroNest('API').error(
        new Error('llave duplicada (telefono)=(+5358765432) de rosa@ejemplo.cu'),
        'Error: x\n    at f (/opt/e24/actual/dist/a.js:1:1)',
        'ExceptionsHandler',
      );
      vigilarConexiones('API', {
        pool: { on: (_e, oyente) => oyente(new Error('connect ECONNREFUSED postgres://e24:secreta@db:5432/e24')) },
      });
    } finally {
      c.soltar();
    }
    const lineas = c.lineas.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lineas).toHaveLength(4);
    for (const l of lineas) {
      expect(typeof l.t).toBe('string');
      expect(['info', 'aviso', 'error', 'alerta']).toContain(l.nivel);
    }
    expect(lineas[0]).toMatchObject({ nivel: 'info', origen: 'worker', msg: 'worker 20261212-1238-fd9ceb4 en marcha' });
    expect(lineas[1]).toMatchObject({
      nivel: 'alerta',
      msg: expect.stringMatching(/^ALERTA notificaciones/),
      fallidas: 2,
    });
    expect(lineas[2]).toMatchObject({ nivel: 'error', origen: 'ExceptionsHandler' });
    expect(String(lineas[2]!.pila)).toContain('/opt/e24/actual/dist/a.js');
    expect(lineas[3]).toMatchObject({ nivel: 'aviso', origen: 'API' });
    const todo = c.lineas.join('\n');
    for (const dato of ['8765432', 'rosa@', 'secreta']) expect(todo).not.toContain(dato);
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('ningún dato personal en los logs (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  // No silencioso: registra cada envío, como en el VPS mientras el proveedor sea el simulado.
  const notificador = new NotificadorSimulado(false);

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'r'.repeat(48) });
    app = await crearAplicacion(entorno, pool, undefined, { notificador });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('un recorrido con teléfono, código, token, nombre, salud y dirección no deja nada de eso en el registro', async () => {
    const TEL = '+53 5 876 5432';
    const c = capturarRegistro();
    let codigo: string;
    let token: string;
    let pacienteId: string;
    try {
      expect(
        (await app.inject({ method: 'POST', url: '/api/v1/auth/codigo', payload: { destino: TEL } })).statusCode,
      ).toBe(202);
      codigo = notificador.ultimoPara('+5358765432')!.datos.codigo!;
      // Un código equivocado (con el teléfono en el cuerpo) y después el bueno.
      const mal = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/verificar',
        payload: { destino: TEL, codigo: codigo === '000000' ? '111111' : '000000' },
      });
      expect(mal.statusCode).toBeGreaterThanOrEqual(400);
      const v = await app.inject({ method: 'POST', url: '/api/v1/auth/verificar', payload: { destino: TEL, codigo } });
      expect(v.statusCode).toBe(200);
      token = (v.json() as { acceso: string }).acceso;
      const auth = { authorization: `Bearer ${token}` };
      const p = await app.inject({
        method: 'POST',
        url: '/api/v1/pacientes',
        headers: auth,
        payload: {
          nombre: 'Rosalía Quintana',
          anioNacimiento: 1938,
          sexo: 'mujer',
          salud: { movilidad: 'encamado', alergias: 'Ibuprofeno' },
          contactoEmergencia: { nombre: 'Yoandra Quintana', telefono: '+53 5 999 8877', parentesco: 'nieta' },
          consentimiento: { otorgadoPor: 'Rosalía Quintana', parentesco: 'ella misma' },
        },
      });
      expect(p.statusCode).toBe(201);
      pacienteId = (p.json() as { id: string }).id;
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/v1/pacientes/${pacienteId}?q=rosalia@ejemplo.cu`,
            headers: auth,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/v1/pacientes/3f2a9c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
            headers: auth,
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      c.soltar();
    }

    const lineas = c.lineas.map((l) => JSON.parse(l) as Record<string, unknown>);
    // Hay registro de acceso de cada petición, con la ruta declarada y no la URL real.
    const accesos = lineas.filter((l) => l.origen === 'http');
    expect(accesos.length).toBeGreaterThanOrEqual(6);
    expect(accesos).toContainEqual(
      expect.objectContaining({ metodo: 'GET', ruta: '/api/v1/pacientes/:id', estado: 200 }),
    );
    expect(accesos).toContainEqual(
      expect.objectContaining({ metodo: 'GET', ruta: '/api/v1/pacientes/:id', estado: 404 }),
    );
    for (const a of accesos) expect(typeof a.ms).toBe('number');
    // El notificador simulado registró el envío, enmascarado.
    expect(lineas.some((l) => l.origen === 'notificador')).toBe(true);

    const todo = c.lineas.join('\n');
    for (const dato of [
      '8765432',
      '876 5432',
      codigo,
      token,
      token.split('.')[1]!,
      'Rosalía',
      'Quintana',
      'Ibuprofeno',
      'Yoandra',
      '9998877',
      '999 8877',
      'rosalia@',
      pacienteId,
      'Bearer',
    ])
      expect(todo, `el registro contiene «${dato}»`).not.toContain(dato);
  });
});
