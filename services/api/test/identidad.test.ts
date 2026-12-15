import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { IdentidadServicio, esDestinoDemo, normalizarDestino } from '../src/identidad/identidad.servicio';
import { NotificadorSimulado, enmascarar } from '../src/notificaciones/notificador';

describe('normalizar destino', () => {
  it('acepta teléfonos y emails, y rechaza lo demás', () => {
    expect(normalizarDestino('+53 5 123 4567')).toEqual({ destino: '+5351234567', canal: 'sms' });
    expect(normalizarDestino('  Abuela@Ejemplo.COM ')).toEqual({ destino: 'abuela@ejemplo.com', canal: 'email' });
    expect(normalizarDestino('123')).toBeNull();
    expect(normalizarDestino('no@email')).toBeNull();
  });

  it('enmascara destinos para los logs', () => {
    expect(enmascarar('+5351234567')).toBe('+53••••4567');
    expect(enmascarar('abuela@ejemplo.com')).toBe('a••••@ejemplo.com');
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('acceso con código de un solo uso (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const notificador = new NotificadorSimulado(true);
  const TEL = '+5351234567';

  const pedir = (destino: string) => app.inject({ method: 'POST', url: '/api/v1/auth/codigo', payload: { destino } });
  const verificar = (destino: string, codigo: string) =>
    app.inject({ method: 'POST', url: '/api/v1/auth/verificar', payload: { destino, codigo } });
  const ultimoCodigo = (destino: string) => notificador.ultimoPara(destino)!.datos.codigo!;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'x'.repeat(40) });
    app = await crearAplicacion(entorno, pool, undefined, { notificador });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE codigo_acceso, usuario CASCADE');
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('pide, recibe y verifica: crea la cuenta de cliente la primera vez', async () => {
    const r = await pedir('+53 5 123 4567');
    expect(r.statusCode).toBe(202);
    expect(r.json()).toEqual({ enviado: true, canal: 'sms', expiraEnSegundos: 600, vistaPrevia: true });
    const codigo = ultimoCodigo(TEL);
    expect(codigo).toMatch(/^\d{6}$/);

    const v = await verificar(TEL, codigo);
    expect(v.statusCode).toBe(200);
    expect(v.json()).toMatchObject({ nuevo: true, usuario: { roles: ['cliente'], idioma: 'es-CU' } });
    const { rows } = await pool.query('SELECT pais FROM usuario WHERE telefono = $1', [TEL]);
    expect(rows[0].pais).toBe('CU');

    // La segunda vez entra a la misma cuenta.
    await pedir(TEL);
    const otra = await verificar(TEL, ultimoCodigo(TEL));
    expect(otra.json()).toMatchObject({ nuevo: false, usuario: { id: v.json().usuario.id } });
  });

  it('D-32: el código solo se muestra a direcciones de demo.enfermera24.com', async () => {
    const demo = await pedir('ana@demo.enfermera24.com');
    expect(demo.json().codigoDemo).toBe(ultimoCodigo('ana@demo.enfermera24.com'));
    const real = await pedir('ana@ejemplo.com');
    expect(real.json()).not.toHaveProperty('codigoDemo');
    // D-114: la app sabe que es la vista previa y avisa de que ese código no va a llegar.
    expect(real.json().vistaPrevia).toBe(true);
    const tel = await pedir(TEL);
    expect(tel.json()).not.toHaveProperty('codigoDemo');
  });

  it('D-32: nunca en producción ni con un notificador real', () => {
    const base = { E24_SECRETO_JWT: 'x'.repeat(40) };
    const visible = (entorno: string, n: { nombre: string }) =>
      (
        new IdentidadServicio({} as never, n as never, { ...base, E24_ENTORNO: entorno } as never) as never as {
          codigoVisibleDemo: boolean;
        }
      ).codigoVisibleDemo;
    expect(visible('piloto', notificador)).toBe(true);
    expect(visible('produccion', notificador)).toBe(false);
    expect(visible('piloto', { nombre: 'sms-real' })).toBe(false);
    expect(esDestinoDemo('x@DEMO.enfermera24.com')).toBe(true);
    expect(esDestinoDemo('x@demo.enfermera24.com.evil.com')).toBe(false);
  });

  it('el código es de un solo uso y nunca se guarda en claro', async () => {
    await pedir(TEL);
    const codigo = ultimoCodigo(TEL);
    const { rows } = await pool.query(
      "SELECT encode(hash, 'hex') AS h, row_to_json(c)::text AS fila FROM codigo_acceso c",
    );
    expect(rows[0].fila).not.toContain(codigo);
    expect((await verificar(TEL, codigo)).statusCode).toBe(200);
    expect((await verificar(TEL, codigo)).json()).toEqual({ error: 'codigo_invalido' });
  });

  it('pedir otro anula el anterior', async () => {
    await pedir(TEL);
    const viejo = ultimoCodigo(TEL);
    await pedir(TEL);
    const nuevo = ultimoCodigo(TEL);
    if (viejo !== nuevo) expect((await verificar(TEL, viejo)).statusCode).toBe(401);
    expect((await verificar(TEL, nuevo)).statusCode).toBe(200);
  });

  it('caduca a los 10 minutos', async () => {
    await pedir(TEL);
    await pool.query("UPDATE codigo_acceso SET expira_en = now() - interval '1 second'");
    expect((await verificar(TEL, ultimoCodigo(TEL))).statusCode).toBe(401);
  });

  it('anula el código tras 5 intentos fallidos', async () => {
    await pedir(TEL);
    const bueno = ultimoCodigo(TEL);
    const malo = bueno === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) expect((await verificar(TEL, malo)).statusCode).toBe(401);
    expect((await verificar(TEL, malo)).json()).toEqual({ error: 'demasiados_intentos' });
    expect((await verificar(TEL, bueno)).statusCode).toBe(401);
  });

  it('limita a 3 códigos por destino cada 15 minutos', async () => {
    for (let i = 0; i < 3; i++) expect((await pedir(TEL)).statusCode).toBe(202);
    const r = await pedir(TEL);
    expect(r.statusCode).toBe(429);
    expect(r.json()).toEqual({ error: 'demasiados_codigos' });
    expect((await pedir('+13055550142')).statusCode).toBe(202);
  });

  it('acepta email y valida la entrada en el servidor', async () => {
    expect((await pedir('Hija@Ejemplo.com')).json()).toMatchObject({ canal: 'email' });
    expect((await pedir('no-es-nada')).json()).toEqual({ error: 'destino_invalido' });
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/verificar',
      payload: { destino: TEL, codigo: 'abc' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('una cuenta suspendida no entra', async () => {
    await pedir(TEL);
    await verificar(TEL, ultimoCodigo(TEL));
    await pool.query("UPDATE usuario SET estado = 'suspendido'");
    await pedir(TEL);
    expect((await verificar(TEL, ultimoCodigo(TEL))).json()).toEqual({ error: 'cuenta_no_activa' });
  });
});
