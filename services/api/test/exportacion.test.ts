import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { type Cifrador, contextoCampo } from '../src/cripto/cifrado';
import { CIFRADOR } from '../src/db/tokens';
import { migrar } from '../src/db/migrar';
import { limpiarFila } from '../src/identidad/exportacion.servicio';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import type { Rol } from '../src/identidad/tokens';

const url = process.env.DATABASE_URL_PRUEBAS;

describe('exportación: limpiar filas', () => {
  it('quita hashes, secretos, claves, rutas de archivo y campos cifrados, y pasa a camelCase', () => {
    const f = limpiarFila({
      id: 'x',
      creado_en: 1,
      hash: 'h',
      secreto_cifrado: 's',
      clave_idempotencia: 'c',
      archivo_ruta: '/r',
      archivo_sha256: 'a',
      salud_cifrada: 'e24c1.x',
      datos_cifrados: 'e24c1.y',
      url_pago: 'u',
      id_externo: 'e',
      codigo_checkin: '1234',
    });
    expect(f).toEqual({ id: 'x', creadoEn: 1 });
  });
});

describe.skipIf(!url)('exportación de los datos propios, GET /yo/datos (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${tokens[quien]}` } : {},
    });

  async function usuario(nombre: string, roles: Rol[], telefono: string) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
      roles,
      telefono,
    ]);
    ids[nombre] = r.rows[0]!.id;
    tokens[nombre] = (await app.get(SesionesServicio).abrir(ids[nombre]!, roles, { mfa: true })).acceso;
  }

  const paciente = (nombre: string, alergias: string) => ({
    nombre,
    anioNacimiento: 1940,
    sexo: 'mujer',
    salud: { movilidad: 'encamado', alergias },
    contactoEmergencia: { nombre: 'Yanet', telefono: '+53 5 234 5678', parentesco: 'sobrina' },
    consentimiento: { otorgadoPor: 'Ana Pérez', parentesco: 'hija' },
  });

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'p'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await usuario('ana', ['cliente'], '+13055550100');
    await usuario('otro', ['cliente'], '+5351110000');
    await usuario('pepa', ['prestador'], '+5352220000');
    await usuario('otra', ['prestador'], '+5353330000');
    expect((await pedir('POST', '/pacientes', 'ana', paciente('Caridad Pérez', 'Penicilina'))).statusCode).toBe(201);
    expect((await pedir('POST', '/pacientes', 'otro', paciente('Juana Otra', 'Sulfas'))).statusCode).toBe(201);
    for (const [quien, nombre] of [
      ['pepa', 'Pepa Prestadora'],
      ['otra', 'Otra Prestadora'],
    ] as const) {
      await pool.query(`INSERT INTO prestador (usuario_id, nombre, sexo, tipo) VALUES ($1, $2, 'mujer', 'cuidado')`, [
        ids[quien],
        nombre,
      ]);
      await pool.query(
        `INSERT INTO documento_verificacion (prestador_id, tipo, archivo_ruta, archivo_sha256, tamano, tipo_mime)
         VALUES ($1, 'carne_identidad', $2, 'abc123', 1000, 'image/jpeg')`,
        [ids[quien], `/datos/${quien}/carne.jpg`],
      );
    }
    // Una solicitud de ana con un turno de pepa, una entrada de bitácora y un mensaje del chat.
    const c = app.get<Cifrador>(CIFRADOR);
    const pac = await pool.query<{ id: string }>('SELECT id FROM paciente WHERE cliente_id = $1', [ids.ana]);
    ids.paciente = pac.rows[0]!.id;
    const s = await pool.query<{ id: string }>('SELECT gen_random_uuid() AS id');
    ids.solicitud = s.rows[0]!.id;
    await pool.query(
      `INSERT INTO solicitud (id, cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo,
                              urgente, forma_pago, precio_centavos, precio_detalle, estado)
       VALUES ($1, $2, $3, 'cuidados_basicos_enfermeria', 'visita', 'plaza', $4, 'indiferente', false, 'tarjeta', 2500,
               '{}', 'asignada')`,
      [
        ids.solicitud,
        ids.ana,
        ids.paciente,
        c.cifrarJson({ direccion: 'Calle Ficticia 12, Vedado' }, contextoCampo('solicitud', ids.solicitud, 'lugar')),
      ],
    );
    const t = await pool.query<{ id: string }>(
      `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado, codigo_checkin)
       VALUES ($1, now() + interval '1 day', now() + interval '25 hours', $2, 'asignado', '4321') RETURNING id`,
      [ids.solicitud, ids.pepa],
    );
    ids.turno = t.rows[0]!.id;
    const b = await pool.query<{ id: string }>('SELECT gen_random_uuid() AS id');
    await pool.query(
      `INSERT INTO bitacora_entrada (id, autor_id, id_local, turno_id, solicitud_id, paciente_id, tipo, datos_cifrados, creado_en)
       VALUES ($1, $2, 'local-0001', $3, $4, $5, 'nota', $6, now())`,
      [
        b.rows[0]!.id,
        ids.pepa,
        ids.turno,
        ids.solicitud,
        ids.paciente,
        c.cifrarJson({ texto: 'Durmió bien' }, contextoCampo('bitacora', b.rows[0]!.id, 'datos')),
      ],
    );
    const m = await pool.query<{ id: string }>('SELECT gen_random_uuid() AS id');
    await pool.query(
      `INSERT INTO chat_mensaje (id, turno_id, solicitud_id, autor_id, autor_rol, texto_cifrado)
       VALUES ($1, $2, $3, $4, 'cliente', $5)`,
      [
        m.rows[0]!.id,
        ids.turno,
        ids.solicitud,
        ids.ana,
        c.cifrar('Llego a las 9', contextoCampo('chat', m.rows[0]!.id, 'texto')),
      ],
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('sin sesión, 401', async () => {
    expect((await pedir('GET', '/yo/datos')).statusCode).toBe(401);
  });

  it('el cliente descarga sus datos: su paciente con la salud descifrada, nada de otros ni de secretos, y queda auditado', async () => {
    const r = await pedir('GET', '/yo/datos', 'ana');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="enfermera24-mis-datos\.json"$/);
    expect(r.headers['cache-control']).toBe('no-store');
    const d = r.json();
    expect(d.formato).toBe('enfermera24.exportacion.v1');
    expect(d.usuario).toMatchObject({ id: ids.ana, telefono: '+13055550100' });
    expect(d.pacientes).toHaveLength(1);
    expect(d.pacientes[0]).toMatchObject({ nombre: 'Caridad Pérez', salud: { alergias: 'Penicilina' } });
    expect(d.pacientes[0].contactoEmergencia).toMatchObject({ nombre: 'Yanet' });
    expect(d.prestador).toBeNull();
    expect(d.solicitudes).toHaveLength(1);
    expect(d.solicitudes[0]).toMatchObject({ id: ids.solicitud, lugar: { direccion: 'Calle Ficticia 12, Vedado' } });
    expect(d.turnos).toHaveLength(1);
    expect(d.turnos[0]).toMatchObject({ id: ids.turno, prestadorId: ids.pepa });
    expect(d.bitacora[0]).toMatchObject({ tipo: 'nota', datos: { texto: 'Durmió bien' } });
    expect(d.chat[0]).toMatchObject({ autorRol: 'cliente', texto: 'Llego a las 9' });
    const texto = r.body;
    expect(texto).not.toContain('4321');
    expect(texto).not.toContain('Juana Otra');
    expect(texto).not.toContain('Sulfas');
    expect(texto).not.toContain(ids.otro);
    expect(texto).not.toContain('e24c1.');
    expect(texto).not.toMatch(/"(hash|secreto|token|claveIdempotencia|archivoRuta)/i);
    const a = await pool.query(
      `SELECT actor_rol, entidad_id FROM auditoria WHERE accion = 'exportar_datos' AND actor = $1`,
      [ids.ana],
    );
    expect(a.rows).toEqual([{ actor_rol: 'cliente', entidad_id: ids.ana }]);
  });

  it('la prestadora recibe su ficha y los metadatos de sus documentos, sin la ruta ni la huella del archivo ni nada de otra', async () => {
    const r = await pedir('GET', '/yo/datos', 'pepa');
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.prestador.ficha).toMatchObject({ usuarioId: ids.pepa, nombre: 'Pepa Prestadora', referencias: [] });
    expect(d.prestador.documentos).toHaveLength(1);
    expect(d.prestador.documentos[0]).toMatchObject({ tipo: 'carne_identidad', tamano: 1000, tipoMime: 'image/jpeg' });
    expect(d.pacientes).toEqual([]);
    // Su turno, lo que escribió y el chat del turno, pero no la solicitud ni la dirección de la clienta
    // ni el código de check-in (le abriría el turno sin estar allí).
    expect(d.solicitudes).toEqual([]);
    expect(d.turnos).toHaveLength(1);
    expect(d.turnos[0].codigoCheckin).toBeUndefined();
    expect(d.bitacora).toHaveLength(1);
    expect(d.chat).toHaveLength(1);
    expect(r.body).not.toContain('Calle Ficticia');
    expect(r.body).not.toContain('4321');
    expect(r.body).not.toContain('/datos/');
    expect(r.body).not.toContain('abc123');
    expect(r.body).not.toContain('Otra Prestadora');
    expect(r.body).not.toContain(ids.otra);
  });

  it('otra cuenta sin relación no recibe nada de ana ni de pepa', async () => {
    const r = await pedir('GET', '/yo/datos', 'otro');
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.pacientes).toHaveLength(1);
    expect(d.solicitudes).toEqual([]);
    expect(d.turnos).toEqual([]);
    expect(d.bitacora).toEqual([]);
    expect(d.chat).toEqual([]);
    for (const x of [ids.ana, ids.pepa, 'Caridad', 'Durmió', 'Llego a las 9']) expect(r.body).not.toContain(x);
  });
});
