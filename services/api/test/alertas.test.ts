import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { rolParaAlerta, tiposAlertaVisibles } from '../src/panel/alertas.servicio';

describe('alertas: qué tipos ve cada rol', () => {
  it('coordinación y soporte ven las de operaciones; finanzas, la conciliación; administración, todas', () => {
    expect(tiposAlertaVisibles(['coordinador'])).toEqual(['sos', 'incidencia_critica', 'retraso_checkin']);
    expect(tiposAlertaVisibles(['soporte'])).toEqual(['sos', 'incidencia_critica', 'retraso_checkin']);
    expect(tiposAlertaVisibles(['finanzas'])).toEqual(['conciliacion']);
    expect(tiposAlertaVisibles(['administrador'])).toEqual([
      'sos',
      'incidencia_critica',
      'retraso_checkin',
      'conciliacion',
    ]);
    expect(tiposAlertaVisibles(['cliente', 'prestador'])).toEqual([]);
    expect(rolParaAlerta(['cliente', 'coordinador'], 'sos')).toBe('coordinador');
    expect(rolParaAlerta(['finanzas'], 'sos')).toBeNull();
    expect(rolParaAlerta(['coordinador'], 'conciliacion')).toBeNull();
    expect(rolParaAlerta(['finanzas'], 'conciliacion')).toBe('finanzas');
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('alertas de operaciones en el panel (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  const alerta: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string) =>
    app.inject({ method, url: `/api/v1${ruta}`, headers: quien ? { authorization: `Bearer ${t[quien]}` } : {} });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const usuarios: Array<[string, string[], boolean, string]> = [
      ['coord', ['coordinador'], true, '+5351230001'],
      ['coordSin2fa', ['coordinador'], false, '+5351230002'],
      ['soporte', ['soporte'], true, '+5351230003'],
      ['finanzas', ['finanzas'], true, '+5351230004'],
      ['ana', ['cliente'], false, '+5351230005'],
    ];
    for (const [nombre, roles, mfa, telefono] of usuarios) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        roles,
        telefono,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa })).acceso;
    }
    const filas: Array<[string, string, string, string]> = [
      ['retraso', 'retraso_checkin', 'turno-1', 'Sin check-in a los 15 min'],
      ['sos', 'sos', 'incidencia-1', 'SOS en el turno 2'],
      ['critica', 'incidencia_critica', 'incidencia-2', 'Incidencia crítica (acoso)'],
      ['conciliacion', 'conciliacion', '2026-12-12/simulado', '2 diferencias'],
    ];
    for (const [nombre, tipo, referencia, mensaje] of filas) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO alerta_operaciones (tipo, referencia, mensaje) VALUES ($1, $2, $3) RETURNING id::text`,
        [tipo, referencia, mensaje],
      );
      alerta[nombre] = r.rows[0]!.id;
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('solo el personal con 2FA: sin sesión 401, cliente 403, coordinación sin 2FA 403 requiere_2fa', async () => {
    expect((await pedir('GET', '/panel/alertas')).statusCode).toBe(401);
    expect((await pedir('GET', '/panel/alertas', 'ana')).statusCode).toBe(403);
    const sin2fa = await pedir('GET', '/panel/alertas', 'coordSin2fa');
    expect(sin2fa.statusCode).toBe(403);
    expect(sin2fa.json()).toMatchObject({ error: 'requiere_2fa' });
    expect((await pedir('POST', `/panel/alertas/${alerta.sos}/vista`, 'ana')).statusCode).toBe(403);
  });

  it('coordinación ve SOS, críticas y retrasos (SOS primero) sin la conciliación; finanzas solo la conciliación', async () => {
    const coord = (await pedir('GET', '/panel/alertas', 'coord')).json() as Array<{ id: string; tipo: string }>;
    expect(coord.map((a) => a.tipo)).toEqual(['sos', 'incidencia_critica', 'retraso_checkin']);
    expect(coord[0]).toMatchObject({ id: alerta.sos, referencia: 'incidencia-1', mensaje: 'SOS en el turno 2' });
    const fin = (await pedir('GET', '/panel/alertas', 'finanzas')).json() as Array<{ tipo: string }>;
    expect(fin.map((a) => a.tipo)).toEqual(['conciliacion']);
    const monitor = (await pedir('GET', '/panel/monitor', 'soporte')).json() as { alertas: Array<{ tipo: string }> };
    expect(monitor.alertas.map((a) => a.tipo)).toEqual(['sos', 'incidencia_critica', 'retraso_checkin']);
  });

  it('coordinación marca vista un SOS: una vez, auditado, y desaparece de la lista y del monitor', async () => {
    const r = await pedir('POST', `/panel/alertas/${alerta.sos}/vista`, 'coord');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: alerta.sos, tipo: 'sos', vistaPor: id.coord, yaVista: false });
    const otra = await pedir('POST', `/panel/alertas/${alerta.sos}/vista`, 'soporte');
    expect(otra.statusCode).toBe(200);
    expect(otra.json()).toMatchObject({ yaVista: true, vistaPor: id.coord });
    const fila = await pool.query(`SELECT vista_en, vista_por FROM alerta_operaciones WHERE id = $1`, [alerta.sos]);
    expect(fila.rows[0].vista_en).not.toBeNull();
    expect(fila.rows[0].vista_por).toBe(id.coord);
    const aud = await pool.query(
      `SELECT actor, actor_rol, valor_nuevo FROM auditoria WHERE accion = 'alerta_vista' AND entidad_id = $1`,
      [alerta.sos],
    );
    expect(aud.rows).toEqual([{ actor: id.coord, actor_rol: 'coordinador', valor_nuevo: { tipo: 'sos' } }]);
    const coord = (await pedir('GET', '/panel/alertas', 'coord')).json() as Array<{ tipo: string }>;
    expect(coord.map((a) => a.tipo)).toEqual(['incidencia_critica', 'retraso_checkin']);
    const monitor = (await pedir('GET', '/panel/monitor', 'coord')).json() as { alertas: Array<{ id: string }> };
    expect(monitor.alertas.map((a) => a.id)).not.toContain(alerta.sos);
  });

  it('cada rol solo marca las suyas: 403 alerta_ajena, 404 si no existe y 400 si el identificador no vale', async () => {
    const ajena = await pedir('POST', `/panel/alertas/${alerta.conciliacion}/vista`, 'coord');
    expect(ajena.statusCode).toBe(403);
    expect(ajena.json()).toMatchObject({ error: 'alerta_ajena' });
    const fin = await pedir('POST', `/panel/alertas/${alerta.critica}/vista`, 'finanzas');
    expect(fin.statusCode).toBe(403);
    expect((await pedir('POST', '/panel/alertas/999999/vista', 'coord')).statusCode).toBe(404);
    expect((await pedir('POST', '/panel/alertas/abc/vista', 'coord')).statusCode).toBe(400);
    const conc = await pedir('POST', `/panel/alertas/${alerta.conciliacion}/vista`, 'finanzas');
    expect(conc.statusCode).toBe(200);
    expect((await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'alerta_vista'`)).rowCount).toBe(2);
  });
});
