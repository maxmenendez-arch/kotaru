import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { REGLAS_ACCIONES, accionRetencion } from '../src/panel/acciones-retencion.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const UUID = '00000000-0000-4000-8000-000000000001';

describe('acciones de retención: validación', () => {
  it('la encuesta y el crédito necesitan cliente; solo el crédito lleva importe y con tope', () => {
    const senal = { tipo: 'par_sin_volver', clienteId: UUID, prestadorId: UUID };
    expect(accionRetencion.safeParse({ tipo: 'encuesta', senal }).success).toBe(true);
    expect(accionRetencion.safeParse({ tipo: 'tarea', senal: { ...senal, clienteId: null } }).success).toBe(true);
    expect(accionRetencion.safeParse({ tipo: 'encuesta', senal: { ...senal, clienteId: null } }).success).toBe(false);
    expect(
      accionRetencion.safeParse({ tipo: 'credito_regreso', senal: { tipo: 'caida_disponibilidad', prestadorId: UUID } })
        .success,
    ).toBe(false);
    expect(accionRetencion.safeParse({ tipo: 'encuesta', senal, importeUsd: 5 }).success).toBe(false);
    expect(
      accionRetencion.safeParse({ tipo: 'credito_regreso', senal, importeUsd: REGLAS_ACCIONES.creditoMaximoUsd + 1 })
        .success,
    ).toBe(false);
    expect(accionRetencion.safeParse({ tipo: 'sancion', senal }).success).toBe(false);
    expect(accionRetencion.safeParse({ tipo: 'tarea', senal, extra: 1 }).success).toBe(false);
  });
});

describe.skipIf(!url)('acciones de retención (con Postgres y datos sintéticos)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (metodo: 'GET' | 'POST', ruta: string, quien?: string, cuerpo?: unknown) =>
    app.inject({
      method: metodo,
      url: `/api/v1${ruta}`,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
      ...(cuerpo === undefined ? {} : { payload: cuerpo as object }),
    });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 's'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.get(ConfiguracionServicio).sembrar();

    const usuarios: Array<[string, string, boolean]> = [
      ['c1', 'cliente', false],
      ['c2', 'cliente', false],
      ['p1', 'prestador', false],
      ['coord', 'coordinador', true],
      ['coordSin2fa', 'coordinador', false],
      ['finanzas', 'finanzas', true],
      ['soporte', 'soporte', true],
    ];
    let n = 0;
    for (const [nombre, rol, mfa] of usuarios) {
      const r = await pool.query<{ id: string }>(
        'INSERT INTO usuario (roles, telefono, idioma) VALUES ($1, $2, $3) RETURNING id',
        [[rol], `+53512500${String(n++).padStart(2, '0')}`, nombre === 'c2' ? 'en' : 'es-CU'],
      );
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, [rol] as never, { mfa })).acceso;
      if (rol === 'cliente') await pool.query('INSERT INTO cliente (usuario_id) VALUES ($1)', [id[nombre]]);
      if (rol === 'prestador')
        await pool.query(
          `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, 'Prestadora sintética', 'mujer', 'enfermeria', 'aprobado')`,
          [id[nombre]],
        );
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('solo coordinación y administración con doble factor actúan; finanzas solo mira', async () => {
    const cuerpo = { tipo: 'encuesta', senal: { tipo: 'par_sin_volver', clienteId: id.c1, prestadorId: id.p1 } };
    expect((await pedir('POST', '/panel/retencion/acciones', undefined, cuerpo)).statusCode).toBe(401);
    for (const quien of ['c1', 'p1', 'finanzas', 'soporte', 'coordSin2fa'])
      expect((await pedir('POST', '/panel/retencion/acciones', quien, cuerpo)).statusCode, quien).toBe(403);
    expect((await pedir('GET', '/panel/retencion/acciones', 'soporte')).statusCode).toBe(403);
    expect((await pedir('GET', '/panel/retencion/acciones', 'finanzas')).statusCode).toBe(200);
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', { tipo: 'encuesta' })).statusCode).toBe(400);
    const desconocido = { ...cuerpo, senal: { ...cuerpo.senal, prestadorId: UUID } };
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', desconocido)).statusCode).toBe(404);
    expect(await pool.query('SELECT 1 FROM accion_retencion')).toHaveProperty('rowCount', 0);
  });

  it('encuesta: aviso push al cliente con plantilla, auditada y sin repetir en 30 días', async () => {
    const cuerpo = { tipo: 'encuesta', senal: { tipo: 'par_sin_volver', clienteId: id.c1, prestadorId: id.p1 } };
    const r = await pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo);
    expect(r.statusCode).toBe(201);
    const accion = r.json();
    expect(accion).toMatchObject({ tipo: 'encuesta', estado: null, importeUsd: null });
    const avisos = await pool.query<{ usuario_id: string; plantilla: string; canal: string; evento: string }>(
      `SELECT usuario_id, plantilla, canal, evento FROM notificacion WHERE clave LIKE $1`,
      [`retencion:${accion.id}%`],
    );
    expect(avisos.rows.length).toBeGreaterThan(0);
    for (const a of avisos.rows) {
      expect(a).toMatchObject({ usuario_id: id.c1, plantilla: 'encuestaRetencion', evento: 'aviso' });
      expect(['sms', 'email']).not.toContain(a.canal);
    }
    const aud = await pool.query(
      `SELECT actor, accion, valor_nuevo FROM auditoria WHERE entidad = 'accion_retencion' AND entidad_id = $1`,
      [accion.id],
    );
    expect(aud.rows).toEqual([
      {
        actor: id.coord,
        accion: 'retencion_encuesta',
        valor_nuevo: { senal: 'par_sin_volver', clienteId: id.c1, prestadorId: id.p1 },
      },
    ]);
    // Otra encuesta al mismo par no; la misma señal con otro cliente sí.
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo)).json()).toEqual({
      error: 'accion_reciente',
    });
    const otro = { ...cuerpo, senal: { ...cuerpo.senal, clienteId: id.c2 } };
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', otro)).statusCode).toBe(201);
    // Pasados los 30 días se puede volver a preguntar.
    await pool.query(`UPDATE accion_retencion SET creado_en = now() - interval '31 days' WHERE cliente_id = $1`, [
      id.c1,
    ]);
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo)).statusCode).toBe(201);
  });

  it('crédito de regreso: al libro de créditos con su importe, aviso al cliente y sin duplicar con dos clics', async () => {
    const cuerpo = {
      tipo: 'credito_regreso',
      senal: { tipo: 'cancelaciones_repetidas', clienteId: id.c2, prestadorId: id.p1 },
      importeUsd: 7.5,
    };
    const [a, b] = await Promise.all([
      pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo),
      pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    const accion = (a.statusCode === 201 ? a : b).json();
    expect(accion).toMatchObject({ tipo: 'credito_regreso', importeUsd: 7.5 });
    const creditos = await pool.query('SELECT cliente_id, importe_centavos, motivo, referencia FROM credito_cliente');
    expect(creditos.rows).toEqual([
      { cliente_id: id.c2, importe_centavos: 750, motivo: 'crédito de regreso', referencia: accion.id },
    ]);
    const aviso = await pool.query<{ plantilla: string; datos: Record<string, string> }>(
      `SELECT plantilla, datos FROM notificacion WHERE clave LIKE $1 LIMIT 1`,
      [`retencion:${accion.id}%`],
    );
    expect(aviso.rows[0]).toMatchObject({ plantilla: 'creditoRegreso', datos: { importe: '7.50 USD' } });
    // Sin importe, el de por defecto.
    const porDefecto = await pedir('POST', '/panel/retencion/acciones', 'coord', {
      tipo: 'credito_regreso',
      senal: { tipo: 'par_sin_volver', clienteId: id.c1, prestadorId: id.p1 },
    });
    expect(porDefecto.json()).toMatchObject({ importeUsd: REGLAS_ACCIONES.creditoPorDefectoUsd });
    const aud = await pool.query(`SELECT valor_nuevo FROM auditoria WHERE accion = 'retencion_credito_regreso'`);
    expect(aud.rows.map((f) => f.valor_nuevo.importeCentavos).sort()).toEqual([500, 750]);
  });

  it('tarea: a la bandeja, una abierta por señal y par, se cierra con nota sin datos de contacto', async () => {
    const cuerpo = {
      tipo: 'tarea',
      senal: { tipo: 'caida_disponibilidad', clienteId: null, prestadorId: id.p1 },
      nota: 'Llamar para saber si sigue disponible',
    };
    const r = await pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo);
    expect(r.statusCode).toBe(201);
    const tarea = r.json();
    expect(tarea).toMatchObject({ tipo: 'tarea', estado: 'abierta', senal: { clienteId: null } });
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo)).json()).toEqual({
      error: 'tarea_abierta',
    });
    // Una tarea no avisa a nadie ni da crédito.
    expect(
      (await pool.query(`SELECT 1 FROM notificacion WHERE clave LIKE $1`, [`retencion:${tarea.id}%`])).rowCount,
    ).toBe(0);

    const lista = (await pedir('GET', '/panel/retencion/acciones', 'coord')).json();
    expect(lista.tareas.map((x: { id: string }) => x.id)).toEqual([tarea.id]);
    expect(lista.recientes.length).toBeGreaterThanOrEqual(4);
    expect(lista).toMatchObject({ diasEntreAcciones: 30, creditoPorDefectoUsd: REGLAS_ACCIONES.creditoPorDefectoUsd });

    expect((await pedir('POST', `/panel/retencion/tareas/${tarea.id}/hecha`, 'finanzas', {})).statusCode).toBe(403);
    expect((await pedir('POST', `/panel/retencion/tareas/${UUID}/hecha`, 'coord', {})).statusCode).toBe(404);
    expect((await pedir('POST', '/panel/retencion/tareas/no-es-uuid/hecha', 'coord', {})).statusCode).toBe(400);
    const hecha = await pedir('POST', `/panel/retencion/tareas/${tarea.id}/hecha`, 'coord', {
      nota: 'Habló con ella; vuelve en enero. Su número +53 5 123 4567',
    });
    expect(hecha.statusCode).toBe(200);
    expect(hecha.json()).toMatchObject({ estado: 'hecha' });
    expect(hecha.json().nota).not.toContain('123 4567');
    expect((await pedir('POST', `/panel/retencion/tareas/${tarea.id}/hecha`, 'coord', {})).json()).toEqual({
      error: 'tarea_cerrada',
    });
    expect((await pedir('GET', '/panel/retencion/acciones', 'coord')).json().tareas).toEqual([]);
    // Cerrada, se puede abrir otra para la misma señal.
    expect((await pedir('POST', '/panel/retencion/acciones', 'coord', cuerpo)).statusCode).toBe(201);
    const aud = await pool.query(`SELECT accion FROM auditoria WHERE entidad_id = $1 ORDER BY creado_en`, [tarea.id]);
    expect(aud.rows.map((f) => f.accion)).toEqual(['retencion_tarea', 'retencion_tarea_hecha']);
    // Ninguna acción toca el estado del prestador: nada de sanción automática.
    expect((await pool.query('SELECT estado FROM prestador WHERE usuario_id = $1', [id.p1])).rows[0].estado).toBe(
      'aprobado',
    );
  });
});
