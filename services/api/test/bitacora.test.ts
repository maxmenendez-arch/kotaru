import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { t as traducir, type ClaveTexto } from '@e24/textos';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import {
  AVISO_BITACORA,
  BitacoraServicio,
  fechaHabana,
  PLANTILLAS,
  lineasBitacora,
  partir,
  validarDatos,
} from '../src/bitacora/bitacora.servicio';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { z } from 'zod';

const url = process.env.DATABASE_URL_PRUEBAS;
const MIN = 60_000;
const HORA = 60 * MIN;

describe('bitácora: reglas puras', () => {
  it('cada plantilla valida sus campos; los signos vitales piden al menos una medida', () => {
    expect(validarDatos('signos_vitales', { pulso: 72, temperatura: 36.6 })).toEqual({ pulso: 72, temperatura: 36.6 });
    expect(validarDatos('signos_vitales', { nota: 'sin medidas' })).toBeNull();
    expect(validarDatos('signos_vitales', { pulso: 900 })).toBeNull();
    expect(validarDatos('signos_vitales', { pulso: 70, otra: 1 })).toBeNull(); // campos fuera de plantilla
    expect(
      validarDatos('medicacion', {
        medicamento: 'Enalapril',
        dosis: '10 mg',
        indicadaPor: 'Dr. Pérez',
        administrada: true,
      }),
    ).not.toBeNull();
    // Sin quién la indicó no se anota: la plataforma no prescribe.
    expect(validarDatos('medicacion', { medicamento: 'Enalapril', dosis: '10 mg', administrada: true })).toBeNull();
    expect(validarDatos('alimentacion', { comida: 'almuerzo', cantidad: 'mitad', liquidosMl: 300 })).not.toBeNull();
    expect(validarDatos('animo', { estado: 'feliz' })).toBeNull();
    // D-115: «va al baño».
    expect(validarDatos('eliminacion', { que: 'deposicion', como: 'panal', nota: 'Normal' })).not.toBeNull();
    expect(validarDatos('eliminacion', { que: 'orina' })).toBeNull();
    expect(validarDatos('eliminacion', { que: 'orina', como: 'cubo' })).toBeNull();
    expect(validarDatos('nota', { texto: '  ' })).toBeNull();
  });

  it('cada tipo, campo y valor cerrado de las plantillas tiene su texto en la web (es/en)', () => {
    const claves: string[] = [];
    for (const [tipo, esquema] of Object.entries(PLANTILLAS)) {
      claves.push(`bitacora.t_${tipo}`);
      for (const [campo, tipoCampo] of Object.entries(esquema.shape) as [string, z.ZodType][]) {
        claves.push(`bitacora.c_${campo}`);
        const base = tipoCampo instanceof z.ZodOptional ? (tipoCampo.unwrap() as z.ZodType) : tipoCampo;
        if (base instanceof z.ZodEnum) for (const v of base.options) claves.push(`bitacora.v_${String(v)}`);
      }
    }
    expect(claves).toContain('bitacora.v_casi_todo');
    expect(claves).toContain('bitacora.c_indicadaPor');
    for (const idioma of ['es-CU', 'en'] as const) {
      const sinTexto = claves.filter((c) => traducir(idioma, c as ClaveTexto) === c);
      expect(sinTexto, idioma).toEqual([]);
    }
  });

  it('parte textos largos y formatea la hora de La Habana', () => {
    expect(partir('uno dos tres cuatro', 9)).toEqual(['uno dos', 'tres', 'cuatro']);
    expect(partir('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)]);
    expect(fechaHabana(Date.parse('2026-07-11T15:05:00Z'))).toBe('11/07/2026 11:05'); // verano: UTC-4
  });

  it('el PDF lleva el aviso visible y cada entrada con sus campos', () => {
    const l = lineasBitacora({
      paciente: 'Caridad',
      generado: Date.parse('2026-12-11T15:05:00Z'),
      idioma: 'es',
      entradas: [
        {
          tipo: 'signos_vitales',
          datos: { temperatura: 36.6 },
          creadoEn: Date.parse('2026-07-11T14:00:00Z'),
          autor: 'Mayra',
        },
      ],
    }).map((x) => x.texto);
    expect(l).toContain('Bitácora de cuidados');
    expect(l.join(' ')).toContain('no da consejo médico ni prescribe');
    expect(l).toContain('11/07/2026 10:00 - Signos vitales - Mayra');
    expect(l).toContain('   Temperatura (°C): 36,6');
    const en = lineasBitacora({ paciente: 'C', generado: 0, idioma: 'en', entradas: [] }).map((x) => x.texto);
    expect(en.join(' ')).toContain('does not give medical advice');
    expect(en).toContain('No entries in this period.');
  });
});

describe.skipIf(!url)('bitácora de cuidados (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let bitacora: BitacoraServicio;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  let pacienteId: string;

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: quien ? { authorization: `Bearer ${t[quien]}` } : {},
    });

  async function usuario(nombre: string, roles: string[]) {
    const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, email) VALUES ($1, $2) RETURNING id', [
      roles,
      `${nombre}@e24.test`,
    ]);
    id[nombre] = r.rows[0]!.id;
    t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa: true })).acceso;
  }

  async function prestadora(nombre: string) {
    await usuario(nombre, ['prestador']);
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado, municipios, servicios, certificaciones, antecedentes_verificados, aprobado_en)
       VALUES ($1, $2, 'mujer', 'enfermeria', 'aprobado', '{Plaza de la Revolución}', '{cuidados_basicos_enfermeria}', '{titulo_enfermeria}', true, now() - interval '400 days')`,
      [id[nombre], nombre],
    );
  }

  /** Turno de 12 h de `quien` en el estado dado, que empezó hace `haceMin` minutos. */
  async function turno(quien: string, haceMin: number, estado = 'en_curso') {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, 2), 20)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'mujer',
      formaPago: 'tarjeta',
    });
    const sid = r.json().id as string;
    const inicio = Date.now() - haceMin * MIN;
    const tr = await pool.query<{ id: string }>(
      `UPDATE turno SET prestador_id = $2, estado = $3, inicio = $4, fin = $5, checkin_en = $4
        WHERE solicitud_id = $1 RETURNING id`,
      [sid, id[quien], estado, new Date(inicio), new Date(inicio + 12 * HORA)],
    );
    return { sid, turnoId: tr.rows[0]!.id, inicio };
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    bitacora = app.get(BitacoraServicio);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('otro', ['cliente']);
    await usuario('coord', ['coordinador']);
    await usuario('hija', ['observador']);
    await usuario('extrano', ['observador']);
    for (const n of ['mayra', 'yanet', 'lidia']) await prestadora(n);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
    await pool.query(
      `INSERT INTO familiar_observador (paciente_id, destino, invitado_por, estado, usuario_id, aceptado_en)
       VALUES ($1, 'hija@e24.test', $2, 'activo', $3, now())`,
      [pacienteId, id.ana, id.hija],
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('criterio: sincronizar dos veces la misma entrada no duplica', async () => {
    const { turnoId, inicio } = await turno('mayra', 60);
    const registradoEn = new Date(inicio + 20 * MIN).toISOString();
    const lote = {
      entradas: [
        {
          idLocal: 'tel-mayra-0001',
          turnoId,
          tipo: 'signos_vitales',
          datos: { pulso: 78, saturacion: 96 },
          registradoEn,
        },
        {
          idLocal: 'tel-mayra-0002',
          turnoId,
          tipo: 'medicacion',
          datos: {
            medicamento: 'Enalapril',
            dosis: '10 mg',
            via: 'oral',
            indicadaPor: 'Dra. Pérez',
            administrada: true,
          },
        },
        { idLocal: 'tel-mayra-0003', turnoId, tipo: 'animo', datos: { estado: 'feliz' } },
      ],
    };
    const r1 = await pedir('POST', '/prestadores/yo/bitacora', 'mayra', lote);
    expect(r1.statusCode).toBe(200);
    const res1 = r1.json().resultados;
    expect(res1.map((x: { estado: string }) => x.estado)).toEqual(['creada', 'creada', 'rechazada']);
    expect(res1[2].error).toBe('datos_invalidos');

    // El teléfono no recibió la respuesta y manda el mismo lote otra vez (y la 0003 ya corregida).
    lote.entradas[2]!.datos = { estado: 'tranquilo' };
    const r2 = await pedir('POST', '/prestadores/yo/bitacora', 'mayra', lote);
    const res2 = r2.json().resultados;
    expect(res2.map((x: { estado: string }) => x.estado)).toEqual(['duplicada', 'duplicada', 'creada']);
    expect(res2[0].id).toBe(res1[0].id);
    expect(res2[1].id).toBe(res1[1].id);
    // Y otra vez, concurrentemente.
    await Promise.all([1, 2, 3].map(() => pedir('POST', '/prestadores/yo/bitacora', 'mayra', lote)));

    const filas = await pool.query<{ datos_cifrados: string; creado_en: Date }>(
      'SELECT datos_cifrados, creado_en FROM bitacora_entrada WHERE turno_id = $1 ORDER BY creado_en',
      [turnoId],
    );
    expect(filas.rowCount).toBe(3);
    // Cifrado: en la base no hay nada en claro.
    for (const f of filas.rows) {
      expect(f.datos_cifrados).toMatch(/^e24c1\./);
      expect(f.datos_cifrados).not.toContain('Enalapril');
    }
    // La hora del teléfono (sin conexión) cuenta.
    expect(filas.rows[0]!.creado_en.toISOString()).toBe(registradoEn);

    // La familia la ve, con el aviso; en orden de creación.
    const vista = await pedir('GET', `/pacientes/${pacienteId}/bitacora`, 'hija');
    expect(vista.statusCode).toBe(200);
    expect(vista.json().aviso).toBe(AVISO_BITACORA.es);
    const entradas = vista.json().entradas;
    expect(entradas).toHaveLength(3);
    expect(entradas[0]).toMatchObject({
      tipo: 'signos_vitales',
      datos: { pulso: 78, saturacion: 96 },
      autor: { nombre: 'mayra' },
    });
    expect(entradas[1].datos.indicadaPor).toBe('Dra. Pérez');
    expect((await pedir('GET', `/pacientes/${pacienteId}/bitacora?idioma=en`, 'ana')).json().aviso).toBe(
      AVISO_BITACORA.en,
    );
  });

  it('solo escribe la prestadora del turno, con el turno en curso o recién terminado', async () => {
    const { turnoId } = await turno('mayra', 30);
    const una = (quien: string, turnoIdX: string, idLocal: string) =>
      pedir('POST', '/prestadores/yo/bitacora', quien, {
        entradas: [{ idLocal, turnoId: turnoIdX, tipo: 'nota', datos: { texto: 'Durmió la siesta.' } }],
      });
    expect((await una('yanet', turnoId, 'tel-yanet-0001')).json().resultados[0].error).toBe('turno_ajeno');
    expect((await una('ana', turnoId, 'tel-ana-00001')).statusCode).toBe(403);
    const futuro = await turno('mayra', -600, 'confirmado');
    expect((await una('mayra', futuro.turnoId, 'tel-mayra-0101')).json().resultados[0].error).toBe(
      'turno_sin_bitacora',
    );
    expect(
      (await una('mayra', '00000000-0000-4000-8000-000000000000', 'tel-mayra-0102')).json().resultados[0].error,
    ).toBe('turno_no_encontrado');
    // Terminado hace más de 72 h: cerrada.
    const viejo = await turno('mayra', 90 * 60, 'completado');
    expect((await una('mayra', viejo.turnoId, 'tel-mayra-0103')).json().resultados[0].error).toBe('bitacora_cerrada');
    // Terminado hace poco: todavía entra lo escrito sin conexión.
    const reciente = await turno('mayra', 14 * 60, 'completado');
    expect((await una('mayra', reciente.turnoId, 'tel-mayra-0104')).json().resultados[0].estado).toBe('creada');
    // Lote vacío o mal formado: 400.
    expect((await pedir('POST', '/prestadores/yo/bitacora', 'mayra', { entradas: [] })).statusCode).toBe(400);
    expect((await una('mayra', turnoId, 'corta')).statusCode).toBe(400);
  });

  it('quién la ve: cliente, familia activa, personal (auditado) y prestadoras que atendieron', async () => {
    const ruta = `/pacientes/${pacienteId}/bitacora`;
    expect((await pedir('GET', ruta, 'ana')).statusCode).toBe(200);
    // pertenencia: GET /pacientes/:id/bitacora
    expect((await pedir('GET', ruta, 'otro')).statusCode).toBe(403);
    expect((await pedir('GET', ruta, 'extrano')).statusCode).toBe(403);
    expect((await pedir('GET', ruta, 'lidia')).statusCode).toBe(403); // nunca atendió a Caridad
    expect((await pedir('GET', `/pacientes/00000000-0000-4000-8000-000000000000/bitacora`, 'ana')).statusCode).toBe(
      404,
    );

    // Yanet atiende otra solicitud de Caridad: ve solo esa, no la de Mayra.
    const { sid, turnoId } = await turno('yanet', 15);
    await bitacora.sincronizar({ usuarioId: id.yanet!, roles: ['prestador'] } as never, {
      entradas: [{ idLocal: 'tel-yanet-0100', turnoId, tipo: 'higiene', datos: { tipo: 'bano' } }],
    });
    const deYanet = (await pedir('GET', ruta, 'yanet')).json().entradas as { solicitudId: string }[];
    expect(deYanet.length).toBe(1);
    expect(deYanet[0]!.solicitudId).toBe(sid);
    const todas = (await pedir('GET', ruta, 'coord')).json().entradas as unknown[];
    expect(todas.length).toBeGreaterThan(4);
    const aud = await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'bitacora_leida' AND actor = $1`, [id.coord]);
    expect(aud.rowCount).toBe(1);
    // Filtro por solicitud.
    expect((await pedir('GET', `${ruta}?solicitudId=${sid}`, 'ana')).json().entradas).toHaveLength(1);
  });

  it('criterio: PDF exportado en prueba', async () => {
    const r = await pedir('GET', `/pacientes/${pacienteId}/bitacora/pdf`, 'hija');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    const pdf = r.rawPayload.toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toContain('(Bit\xe1cora de cuidados)');
    expect(pdf).toContain('Paciente: Caridad');
    expect(pdf).toContain('no da consejo m\xe9dico ni prescribe');
    expect(pdf).toContain('Medicamento: Enalapril');
    expect(pdf).toContain('Indicada por: Dra. P\xe9rez');
    // La tabla xref apunta a cada objeto.
    const inicioXref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(inicioXref, inicioXref + 4)).toBe('xref');
    const desplazamientos = [...pdf.slice(inicioXref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    desplazamientos.forEach((d, i) => expect(pdf.slice(d).startsWith(`${i + 1} 0 obj\n`)).toBe(true));

    const en = await pedir('GET', `/pacientes/${pacienteId}/bitacora/pdf?idioma=en`, 'ana');
    expect(en.rawPayload.toString('latin1')).toContain('does not give medical advice');
    // pertenencia: GET /pacientes/:id/bitacora/pdf
    expect((await pedir('GET', `/pacientes/${pacienteId}/bitacora/pdf`, 'otro')).statusCode).toBe(403);
  });

  it('plantillas para la app, con el aviso', async () => {
    const r = await pedir('GET', '/bitacora/plantillas', 'mayra');
    expect(r.statusCode).toBe(200);
    expect(r.json().aviso.es).toBe(AVISO_BITACORA.es);
    expect(r.json().tipos).toHaveLength(11);
    expect(r.json().tipos.find((x: { tipo: string }) => x.tipo === 'medicacion').campos).toContain('indicadaPor');
  });
});
