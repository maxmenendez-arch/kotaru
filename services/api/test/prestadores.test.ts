import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { Enlaces, detectarTipo } from '../src/archivos/almacen';
import { leerEntorno } from '../src/config/entorno';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import type { Rol } from '../src/identidad/tokens';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('CARNE-DE-IDENTIDAD-PRUEBA')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('SELFIE')]);
const PDF = Buffer.from('%PDF-1.7 TITULO DE LICENCIADA EN ENFERMERIA');

describe('tipo de archivo por sus primeros bytes', () => {
  it('reconoce JPEG, PNG, WebP y PDF; rechaza lo demás', () => {
    expect(detectarTipo(JPEG)).toBe('image/jpeg');
    expect(detectarTipo(PNG)).toBe('image/png');
    expect(detectarTipo(Buffer.from('RIFF0000WEBPVP8 '))).toBe('image/webp');
    expect(detectarTipo(PDF)).toBe('application/pdf');
    expect(detectarTipo(Buffer.from('<script>alert(1)</script>'))).toBeNull();
  });

  it('enlaces firmados: válidos hasta que vencen, inútiles si se tocan', () => {
    const e = new Enlaces('x'.repeat(40));
    const ahora = 1_800_000_000;
    const f = e.firmar('doc', ahora + 300);
    expect(e.valido('doc', ahora + 300, f, ahora)).toBe(true);
    expect(e.valido('doc', ahora + 300, f, ahora + 301)).toBe(false);
    expect(e.valido('otro', ahora + 300, f, ahora)).toBe(false);
    expect(e.valido('doc', ahora + 900, f, ahora)).toBe(false);
  });
});

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('alta y verificación de prestadores (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  const dir = mkdtempSync(join(tmpdir(), 'e24-docs-'));
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  const docs: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });
  const subir = (tipo: string, datos: Buffer, mime = 'application/octet-stream', extra = '') =>
    app.inject({
      method: 'POST',
      url: `/api/v1/prestadores/yo/documentos?tipo=${tipo}${extra}`,
      payload: datos,
      headers: { authorization: `Bearer ${t.yanet}`, 'content-type': mime },
    });

  async function usuario(nombre: string, roles: Rol[]) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
      roles,
      `${nombre}@e24.test`,
    ]);
    id[nombre] = r.rows[0]!.id;
    t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles, { mfa: true })).acceso;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({
      NODE_ENV: 'test',
      DATABASE_URL: url!,
      E24_SECRETO_JWT: 'v'.repeat(48),
      E24_ARCHIVOS_DIR: dir,
    });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await usuario('yanet', ['cliente']);
    await usuario('verificadora', ['verificador']);
    await usuario('coordinador', ['coordinador']);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('la candidata se registra con zonas, servicios y referencias cifradas', async () => {
    const r = await pedir('POST', '/prestadores/solicitud', 'yanet', {
      nombre: 'Yanet Rodríguez',
      sexo: 'mujer',
      tipo: 'enfermeria',
      municipios: ['Plaza de la Revolución', 'Centro Habana'],
      servicios: ['cuidados_basicos_enfermeria'],
      capacidades: ['encamados'],
      referencias: [{ nombre: 'Dra. Pérez', telefono: '+5357778888', relacion: 'jefa de sala' }],
    });
    expect(r.statusCode).toBe(201);
    expect((await pedir('POST', '/prestadores/solicitud', 'yanet', {})).statusCode).toBe(400);
    const { rows } = await pool.query('SELECT referencias_cifradas FROM prestador');
    expect(rows[0].referencias_cifradas).not.toContain('Pérez');
    expect(
      (
        await pedir('POST', '/prestadores/solicitud', 'coordinador', {
          nombre: 'X Y',
          sexo: 'hombre',
          tipo: 'cuidado',
          municipios: ['Atlantis'],
          servicios: ['cuidados_basicos_enfermeria'],
        })
      ).statusCode,
    ).toBe(400);
  });

  it('sube documentos cifrados; rechaza tipos no permitidos y archivos grandes', async () => {
    for (const [tipo, datos, mime] of [
      ['carne_identidad', JPEG, 'image/jpeg'],
      ['selfie', PNG, 'image/png'],
      ['titulo_enfermeria', PDF, 'application/pdf'],
      ['antecedentes_penales', PDF, 'application/pdf'],
    ] as const) {
      const r = await subir(tipo, datos, mime);
      expect(r.statusCode, tipo).toBe(201);
      docs[tipo] = r.json().id;
    }
    expect((await subir('selfie', Buffer.from('<html>'))).json()).toEqual({ error: 'tipo_archivo_no_permitido' });
    expect((await subir('pasaporte', JPEG)).json()).toEqual({ error: 'tipo_documento_invalido' });
    expect((await subir('carne_identidad', Buffer.concat([JPEG, Buffer.alloc(6 * 1024 * 1024)]))).statusCode).toBe(413);
    const enDisco = readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.e24'));
    expect(enDisco).toHaveLength(4);
    for (const f of enDisco) expect(readFileSync(join(dir, String(f)), 'utf8')).not.toContain('ENFERMERIA');
  });

  it('la verificadora ve la cola y el documento por enlace firmado de 5 minutos (auditado)', async () => {
    expect((await pedir('GET', '/verificacion/cola', 'verificadora')).json()).toMatchObject([
      { id: id.yanet, nombre: 'Yanet Rodríguez', documentosPendientes: 4 },
    ]);
    expect((await pedir('GET', '/verificacion/cola', 'yanet')).statusCode).toBe(403);
    const enlace = (await pedir('GET', `/documentos/${docs.titulo_enfermeria}/enlace`, 'verificadora')).json();
    expect(enlace.expiraEnSegundos).toBe(300);
    const archivo = await app.inject({ method: 'GET', url: enlace.url });
    expect(archivo.statusCode).toBe(200);
    expect(archivo.headers['content-type']).toBe('application/pdf');
    expect(archivo.headers['cache-control']).toBe('no-store');
    // El PDF se descarga como adjunto y aislado (A-05): nada suyo corre en el origen del sitio.
    expect(archivo.headers['content-disposition']).toBe(
      `attachment; filename="documento-${docs.titulo_enfermeria}.pdf"`,
    );
    expect(archivo.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(archivo.headers['x-content-type-options']).toBe('nosniff');
    expect(archivo.rawPayload.equals(PDF)).toBe(true);
    const foto = await app.inject({
      method: 'GET',
      url: (await pedir('GET', `/documentos/${docs.selfie}/enlace`, 'verificadora')).json().url,
    });
    expect(foto.statusCode).toBe(200);
    expect(foto.headers['content-type']).toBe('image/png');
    expect(foto.headers['content-disposition']).toBe('inline');
    expect(foto.headers['content-security-policy']).toContain('sandbox');
    expect(foto.headers['content-security-policy']).not.toContain('script-src');
    const alterada = enlace.url.replace(
      /firma=([^&]+)/,
      (_: string, f: string) => `firma=${f[0] === 'A' ? 'B' : 'A'}${f.slice(1)}`,
    );
    expect((await app.inject({ method: 'GET', url: alterada })).statusCode).toBe(403);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM auditoria WHERE accion = 'ver_documento'`);
    expect(rows[0].n).toBe(2);
    const exp = (await pedir('GET', `/prestadores/${id.yanet}`, 'verificadora')).json();
    expect(exp.referencias).toEqual([{ nombre: 'Dra. Pérez', telefono: '+5357778888', relacion: 'jefa de sala' }]);
  });

  it('no aprueba sin cumplir todos los requisitos y dice cuáles faltan', async () => {
    const r = await pedir('POST', `/prestadores/${id.yanet}/estado`, 'verificadora', {
      estado: 'aprobado',
      motivo: 'prueba',
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().faltan).toEqual([
      'carne_identidad',
      'selfie',
      'titulo_enfermeria',
      'codigo_conducta',
      'entrevista',
      'prueba_conocimientos',
    ]);
  });

  it('revisa documentos: el título da la certificación y los antecedentes se borran tras revisar', async () => {
    for (const tipo of ['carne_identidad', 'selfie', 'titulo_enfermeria']) {
      expect(
        (await pedir('POST', `/documentos/${docs[tipo]}/revision`, 'verificadora', { decision: 'aprobado' }))
          .statusCode,
      ).toBe(200);
    }
    const ant = await pedir('POST', `/documentos/${docs.antecedentes_penales}/revision`, 'verificadora', {
      decision: 'aprobado',
    });
    expect(ant.json()).toEqual({ estado: 'aprobado', archivoBorrado: true });
    expect(readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.e24'))).toHaveLength(3);
    expect((await pedir('GET', `/documentos/${docs.antecedentes_penales}/enlace`, 'verificadora')).json()).toEqual({
      error: 'documento_borrado',
    });
    expect(
      (await pedir('POST', `/documentos/${docs.selfie}/revision`, 'verificadora', { decision: 'rechazado' }))
        .statusCode,
    ).toBe(409);
    const perfil = (await pedir('GET', '/prestadores/yo', 'yanet')).json();
    expect(perfil).toMatchObject({
      certificaciones: ['titulo_enfermeria'],
      antecedentesVerificados: true,
      estado: 'solicitud',
    });
  });

  it('con código de conducta, entrevista y prueba, se aprueba y recibe el rol de prestador', async () => {
    expect((await pedir('POST', '/prestadores/yo/codigo-conducta', 'yanet')).json()).toEqual({ aceptado: true });
    const r = await pedir('POST', `/prestadores/${id.yanet}/estado`, 'verificadora', {
      estado: 'aprobado',
      motivo: 'Entrevista y prueba superadas',
      entrevistaOk: true,
      pruebaOk: true,
    });
    expect(r.json()).toEqual({ estado: 'aprobado' });
    const { rows } = await pool.query('SELECT roles FROM usuario WHERE id = $1', [id.yanet]);
    expect(rows[0].roles).toEqual(['cliente', 'prestador']);
    const reverificar = await pool.query(`SELECT reverificar_antes > now()::date + 360 AS ok FROM prestador`);
    expect(reverificar.rows[0].ok).toBe(true);
  });

  it('suspender es cosa de coordinación, no de verificación', async () => {
    const cuerpo = { estado: 'suspendido', motivo: 'Incidencia de seguridad en revisión' };
    expect((await pedir('POST', `/prestadores/${id.yanet}/estado`, 'verificadora', cuerpo)).json()).toEqual({
      error: 'rol_insuficiente',
    });
    expect((await pedir('POST', `/prestadores/${id.yanet}/estado`, 'coordinador', cuerpo)).json()).toEqual({
      estado: 'suspendido',
    });
    const { rows } = await pool.query(`SELECT accion FROM auditoria WHERE entidad = 'prestador' ORDER BY id`);
    expect(rows.map((x) => x.accion)).toEqual(['cambiar_estado_prestador', 'cambiar_estado_prestador']);
  });

  it('sin antecedentes se aprueba igual y abre un plazo de 90 días que no se reinicia (D-121)', async () => {
    await usuario('lidia', ['cliente']);
    expect(
      (
        await pedir('POST', '/prestadores/solicitud', 'lidia', {
          nombre: 'Lidia Sintética',
          sexo: 'mujer',
          tipo: 'enfermeria',
          municipios: ['Cerro'],
          servicios: ['cuidados_basicos_enfermeria'],
          capacidades: [],
        })
      ).statusCode,
    ).toBe(201);
    for (const [tipo, datos, mime] of [
      ['carne_identidad', JPEG, 'image/jpeg'],
      ['selfie', PNG, 'image/png'],
      ['titulo_enfermeria', PDF, 'application/pdf'],
    ] as const) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/prestadores/yo/documentos?tipo=${tipo}`,
        payload: datos,
        headers: { authorization: `Bearer ${t.lidia}`, 'content-type': mime },
      });
      await pedir('POST', `/documentos/${r.json().id}/revision`, 'verificadora', { decision: 'aprobado' });
    }
    await pedir('POST', '/prestadores/yo/codigo-conducta', 'lidia');
    const aprobar = () =>
      pedir('POST', `/prestadores/${id.lidia}/estado`, 'coordinador', {
        estado: 'aprobado',
        motivo: 'Entrevista y prueba superadas',
        entrevistaOk: true,
        pruebaOk: true,
      });
    expect((await aprobar()).json()).toEqual({ estado: 'aprobado' });
    const { rows } = await pool.query<{ hoy: string }>(
      `SELECT to_char((now() AT TIME ZONE 'America/Havana')::date + 90, 'YYYY-MM-DD') AS hoy`,
    );
    const limite = rows[0]!.hoy;
    expect((await pedir('GET', '/prestadores/yo', 'lidia')).json()).toMatchObject({
      estado: 'aprobado',
      antecedentesVerificados: null,
      antecedentesLimite: limite,
    });
    expect((await pedir('GET', `/prestadores/${id.lidia}`, 'verificadora')).json().antecedentesLimite).toBe(limite);
    // Yanet aprobó con antecedentes: sin plazo.
    expect((await pedir('GET', '/prestadores/yo', 'yanet')).json().antecedentesLimite).toBeNull();
    // A 90 días no sale en «por vencer» a 30 días; a 10 días sí.
    const porVencer = async () => (await pedir('GET', '/verificacion/por-vencer?dias=30', 'verificadora')).json();
    expect((await porVencer()).antecedentes).toEqual([]);
    await pool.query(`UPDATE prestador SET antecedentes_limite = antecedentes_limite - 80 WHERE usuario_id = $1`, [
      id.lidia,
    ]);
    expect((await porVencer()).antecedentes).toEqual([
      { id: id.lidia, nombre: 'Lidia Sintética', limite: expect.any(String), enRevision: false },
    ]);
    // Suspender y volver a aprobar no reinicia el plazo.
    await pedir('POST', `/prestadores/${id.lidia}/estado`, 'coordinador', {
      estado: 'suspendido',
      motivo: 'Prueba de plazo',
    });
    expect((await aprobar()).json()).toEqual({ estado: 'aprobado' });
    const tras = await pool.query(
      `SELECT antecedentes_limite = (now() AT TIME ZONE 'America/Havana')::date + 10 AS igual FROM prestador WHERE usuario_id = $1`,
      [id.lidia],
    );
    expect(tras.rows[0].igual).toBe(true);
  });
});
