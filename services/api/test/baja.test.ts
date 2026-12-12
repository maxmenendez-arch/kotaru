import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { hash } from '@node-rs/argon2';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { type Cifrador, contextoCampo } from '../src/cripto/cifrado';
import { CIFRADOR } from '../src/db/tokens';
import { migrar } from '../src/db/migrar';
import { PARAMETROS_ARGON2 } from '../src/identidad/contrasena.servicio';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { NotificadorSimulado } from '../src/notificaciones/notificador';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('baja de la cuenta, POST /yo/baja (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let cifrador: Cifrador;
  const notificador = new NotificadorSimulado(true);
  const CLAVE = 'Malecón al atardecer 1959';
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let renovacionAna = '';

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${tokens[quien]}` } : {},
    });
  const codigoPara = async (destino: string) => {
    await pedir('POST', '/auth/codigo', undefined, { destino });
    return notificador.ultimoPara(destino)!.datos.codigo!;
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'b'.repeat(48) });
    app = await crearAplicacion(entorno, pool, undefined, { notificador });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    cifrador = app.get<Cifrador>(CIFRADOR);

    // Ana entra con código (cuenta de cliente nueva) y registra a su madre.
    const entrada = (
      await pedir('POST', '/auth/verificar', undefined, {
        destino: '+5351234567',
        codigo: await codigoPara('+5351234567'),
      })
    ).json();
    tokens.ana = entrada.acceso;
    renovacionAna = entrada.renovacion;
    ids.ana = entrada.usuario.id;
    const p = await pedir('POST', '/pacientes', 'ana', {
      nombre: 'Caridad Pérez',
      anioNacimiento: 1940,
      sexo: 'mujer',
      salud: { movilidad: 'encamado', alergias: 'Penicilina' },
      contactoEmergencia: { nombre: 'Yanet', telefono: '+53 5 234 5678', parentesco: 'sobrina' },
    });
    expect(p.statusCode).toBe(201);
    ids.paciente = p.json().id;

    const sesiones = app.get(SesionesServicio);
    for (const [quien, roles, telefono] of [
      ['pepa', ['prestador'], '+5352220000'],
      ['coco', ['coordinador'], '+5353330000'],
      ['bea', ['cliente'], '+5354440000'],
    ] as const) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        roles,
        telefono,
      ]);
      ids[quien] = r.rows[0]!.id;
      tokens[quien] = (await sesiones.abrir(ids[quien]!, [...roles], { mfa: true })).acceso;
    }
    await pool.query(`INSERT INTO cliente (usuario_id, creditos_usd) VALUES ($1, 5)`, [ids.bea]);
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, lat, lon) VALUES ($1, 'Pepa Prestadora', 'mujer', 'cuidado', 23.1, -82.4)`,
      [ids.pepa],
    );
    await pool.query(`INSERT INTO usuario_contrasena (usuario_id, hash) VALUES ($1, $2)`, [
      ids.pepa,
      await hash(CLAVE, PARAMETROS_ARGON2),
    ]);
    await pool.query(
      `INSERT INTO documento_verificacion (prestador_id, tipo, archivo_ruta, archivo_sha256, tamano, tipo_mime)
       VALUES ($1, 'carne_identidad', 'pepa/no-existe.jpg', 'abc123', 1000, 'image/jpeg')`,
      [ids.pepa],
    );

    // Una solicitud de Ana con un turno de Pepa (sin terminar), bitácora y chat de las dos.
    const [s] = (await pool.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows;
    ids.solicitud = s!.id;
    await pool.query(
      `INSERT INTO solicitud (id, cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo,
                              urgente, forma_pago, precio_centavos, precio_detalle, estado)
       VALUES ($1, $2, $3, 'cuidados_basicos_enfermeria', 'visita', 'plaza', $4, 'indiferente', false, 'tarjeta', 2500,
               '{}', 'asignada')`,
      [
        ids.solicitud,
        ids.ana,
        ids.paciente,
        cifrador.cifrarJson(
          { direccion: 'Calle Ficticia 12, Vedado' },
          contextoCampo('solicitud', ids.solicitud, 'lugar'),
        ),
      ],
    );
    const t = await pool.query<{ id: string }>(
      `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado)
       VALUES ($1, now() + interval '1 day', now() + interval '25 hours', $2, 'asignado') RETURNING id`,
      [ids.solicitud, ids.pepa],
    );
    ids.turno = t.rows[0]!.id;
    for (const [nombre, autor] of [
      ['bitacora', 'pepa'],
      ['chatAna', 'ana'],
      ['chatPepa', 'pepa'],
    ] as const) {
      ids[nombre] = (await pool.query<{ id: string }>('SELECT gen_random_uuid() AS id')).rows[0]!.id;
      if (nombre === 'bitacora') {
        await pool.query(
          `INSERT INTO bitacora_entrada (id, autor_id, id_local, turno_id, solicitud_id, paciente_id, tipo, datos_cifrados, creado_en)
           VALUES ($1, $2, 'local-0001', $3, $4, $5, 'nota', $6, now())`,
          [
            ids[nombre],
            ids[autor],
            ids.turno,
            ids.solicitud,
            ids.paciente,
            cifrador.cifrarJson({ texto: 'Durmió bien' }, contextoCampo('bitacora', ids[nombre]!, 'datos')),
          ],
        );
      } else {
        await pool.query(
          `INSERT INTO chat_mensaje (id, turno_id, solicitud_id, autor_id, autor_rol, texto_cifrado)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            ids[nombre],
            ids.turno,
            ids.solicitud,
            ids[autor],
            autor === 'ana' ? 'cliente' : 'prestador',
            cifrador.cifrar(`Hola, soy ${autor}`, contextoCampo('chat', ids[nombre]!, 'texto')),
          ],
        );
      }
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('sin sesión 401, cuerpo inválido 400 y el personal no se da de baja solo (403)', async () => {
    expect((await pedir('POST', '/yo/baja', undefined, { contrasena: CLAVE })).statusCode).toBe(401);
    expect((await pedir('POST', '/yo/baja', 'ana', {})).statusCode).toBe(400);
    expect((await pedir('POST', '/yo/baja', 'ana', { contrasena: CLAVE, codigo: '123456' })).statusCode).toBe(400);
    const r = await pedir('POST', '/yo/baja', 'coco', { contrasena: CLAVE });
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('personal_no_se_da_de_baja');
  });

  it('con un turno sin terminar o créditos: 409 con los motivos, sin gastar el código', async () => {
    const codigo = await codigoPara('+5351234567');
    const r = await pedir('POST', '/yo/baja', 'ana', { destino: '+5351234567', codigo });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ error: 'baja_no_permitida', motivos: ['turnos_pendientes'] });
    const p = await pedir('POST', '/yo/baja', 'pepa', { contrasena: CLAVE });
    expect(p.json().motivos).toEqual(['turnos_pendientes']);
    const b = await pedir('POST', '/yo/baja', 'bea', { contrasena: CLAVE });
    expect(b.statusCode).toBe(409);
    expect(b.json().motivos).toEqual(['creditos_pendientes']);
    expect((await pool.query(`SELECT estado FROM usuario WHERE id = $1`, [ids.ana])).rows[0].estado).toBe('activo');

    // Termina el turno: el mismo código sigue valiendo (no se gastó con el 409).
    await pool.query(`UPDATE turno SET estado = 'completado' WHERE id = $1`, [ids.turno]);
    expect((await pedir('POST', '/yo/baja', 'ana', { destino: '+5351234567', codigo: '000000' })).statusCode).toBe(401);
    const ajeno = await pedir('POST', '/yo/baja', 'ana', { destino: '+5354440000', codigo });
    expect(ajeno.statusCode).toBe(403);
    expect(ajeno.json().error).toBe('destino_ajeno');
    const ok = await pedir('POST', '/yo/baja', 'ana', { destino: '+5351234567', codigo });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ baja: true });
  });

  it('la clienta queda sin contacto, sin sesiones y sin datos personales legibles; lo ajeno se conserva', async () => {
    const u = (await pool.query(`SELECT estado, telefono, email, pais, baja_en FROM usuario WHERE id = $1`, [ids.ana]))
      .rows[0];
    expect(u).toMatchObject({ estado: 'baja', telefono: null, email: null, pais: null });
    expect(u.baja_en).not.toBeNull();

    const pac = (await pool.query('SELECT * FROM paciente WHERE id = $1', [ids.paciente])).rows[0];
    expect(pac).toMatchObject({ nombre: 'Paciente dado de baja', anio_nacimiento: null, contacto_cifrado: null });
    expect(pac.archivado_en).not.toBeNull();
    expect(cifrador.descifrarJson(pac.salud_cifrada, contextoCampo('paciente', ids.paciente!, 'salud'))).toEqual({});
    const sol = (await pool.query('SELECT lugar_cifrado FROM solicitud WHERE id = $1', [ids.solicitud])).rows[0];
    expect(cifrador.descifrarJson(sol.lugar_cifrado, contextoCampo('solicitud', ids.solicitud!, 'lugar'))).toEqual({});
    const bit = (await pool.query('SELECT datos_cifrados FROM bitacora_entrada WHERE id = $1', [ids.bitacora])).rows[0];
    expect(cifrador.descifrarJson(bit.datos_cifrados, contextoCampo('bitacora', ids.bitacora!, 'datos'))).toEqual({
      borrado: true,
    });
    const chat = async (id: string) =>
      cifrador.descifrar(
        (await pool.query('SELECT texto_cifrado FROM chat_mensaje WHERE id = $1', [id])).rows[0].texto_cifrado,
        contextoCampo('chat', id, 'texto'),
      );
    expect(await chat(ids.chatAna!)).toMatch(/borrado/);
    expect(await chat(ids.chatPepa!)).toBe('Hola, soy pepa');

    // Sesiones revocadas, auditoría y el teléfono libre: un código nuevo abre una cuenta nueva y vacía.
    expect((await pedir('POST', '/auth/renovar', undefined, { renovacion: renovacionAna })).statusCode).toBe(401);
    expect(
      (await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'baja_cuenta' AND actor = $1`, [ids.ana])).rowCount,
    ).toBe(1);
    const otra = await pedir('POST', '/yo/baja', 'ana', {
      destino: '+5351234567',
      codigo: await codigoPara('+5351234567'),
    });
    expect(otra.statusCode).toBe(403);
    const nueva = (
      await pedir('POST', '/auth/verificar', undefined, {
        destino: '+5351234567',
        codigo: await codigoPara('+5351234567'),
      })
    ).json();
    expect(nueva.nuevo).toBe(true);
    expect(nueva.usuario.id).not.toBe(ids.ana);
  });

  it('la prestadora con contraseña: la incorrecta da 403; la buena borra ficha, contraseña y archivos', async () => {
    const mal = await pedir('POST', '/yo/baja', 'pepa', { contrasena: 'otra cosa distinta' });
    expect(mal.statusCode).toBe(403);
    expect(mal.json().error).toBe('confirmacion_invalida');
    expect((await pedir('POST', '/yo/baja', 'pepa', { contrasena: CLAVE })).json()).toEqual({ baja: true });
    const f = (await pool.query('SELECT * FROM prestador WHERE usuario_id = $1', [ids.pepa])).rows[0];
    expect(f).toMatchObject({ estado: 'baja', nombre: 'Prestador dado de baja', lat: null, lon: null });
    const d = (
      await pool.query('SELECT archivo_ruta, borrado_en FROM documento_verificacion WHERE prestador_id = $1', [
        ids.pepa,
      ])
    ).rows[0];
    expect(d.archivo_ruta).toBeNull();
    expect(d.borrado_en).not.toBeNull();
    expect((await pool.query('SELECT 1 FROM usuario_contrasena WHERE usuario_id = $1', [ids.pepa])).rowCount).toBe(0);
    // El turno y la calificación del servicio siguen (sin datos personales), para la contabilidad y el historial.
    expect((await pool.query('SELECT prestador_id FROM turno WHERE id = $1', [ids.turno])).rows[0].prestador_id).toBe(
      ids.pepa,
    );
  });
});
