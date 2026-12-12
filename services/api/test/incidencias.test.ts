import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { CalificacionesServicio, finServicio } from '../src/incidencias/calificaciones.servicio';
import {
  gravedadDe,
  IncidenciasServicio,
  NUMEROS_EMERGENCIA,
  responderAntes,
} from '../src/incidencias/incidencias.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const MIN = 60_000;
const HORA = 60 * MIN;

describe('incidencias: reglas puras', () => {
  it('seguridad, acoso y SOS son críticas (2 h); el resto, 24 h, salvo que se marquen graves', () => {
    expect(gravedadDe('seguridad')).toBe('critica');
    expect(gravedadDe('acoso')).toBe('critica');
    expect(gravedadDe('sos')).toBe('critica');
    for (const t of ['no_presentado', 'retraso', 'trato_inadecuado', 'dano_perdida', 'cobro'] as const) {
      expect(gravedadDe(t)).toBe('normal');
    }
    expect(gravedadDe('dano_perdida', true)).toBe('critica');
    expect(responderAntes('critica', 0).getTime()).toBe(2 * HORA);
    expect(responderAntes('normal', 0).getTime()).toBe(24 * HORA);
  });

  it('el fin del servicio es el check-out si lo hubo', () => {
    const fin = new Date(10 * HORA);
    expect(finServicio({ fin, checkout_en: null })).toBe(fin);
    const co = new Date(9 * HORA);
    expect(finServicio({ fin, checkout_en: co })).toBe(co);
  });

  it('números de emergencia de la especificación, marcados como pendientes de verificar', () => {
    expect(NUMEROS_EMERGENCIA.numeros.map((n) => n.numero)).toEqual(['104', '105', '106']);
    expect(NUMEROS_EMERGENCIA.verificados).toBe(false);
    expect(NUMEROS_EMERGENCIA.protocolo.es).toMatch(/primero a emergencias/);
  });
});

describe.skipIf(!url)('incidencias y SOS (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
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

  async function turno(quien: string | null, enMin: number, estado = 'en_curso') {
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
    const inicio = Date.now() + enMin * MIN;
    const tr = await pool.query<{ id: string }>(
      `UPDATE turno SET prestador_id = $2, estado = $3, inicio = $4, fin = $5 WHERE solicitud_id = $1 RETURNING id`,
      [sid, quien ? id[quien] : null, estado, new Date(inicio), new Date(inicio + 12 * HORA)],
    );
    return { sid, turnoId: tr.rows[0]!.id, inicio };
  }

  const estadoPrestadora = async (n: string) =>
    (await pool.query('SELECT estado, motivo_estado FROM prestador WHERE usuario_id = $1', [id[n]])).rows[0];

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('otro', ['cliente']);
    await usuario('coord', ['coordinador']);
    await usuario('coord2', ['coordinador']);
    await usuario('soporte', ['soporte']);
    for (const n of ['mayra', 'yanet']) await prestadora(n);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('criterio: flujo de incidencia crítica (acoso → suspensión preventiva, alerta, evidencias y resolución)', async () => {
    const { turnoId, sid } = await turno('mayra', -60);
    const antes = Date.now();
    const r = await pedir('POST', `/turnos/${turnoId}/incidencias`, 'ana', {
      tipo: 'acoso',
      descripcion: 'Comentarios ofensivos y fuera de lugar durante el servicio.',
      idLocal: 'tel-ana-incid-0001',
    });
    expect(r.statusCode).toBe(201);
    const inc = r.json();
    expect(inc).toMatchObject({
      tipo: 'acoso',
      gravedad: 'critica',
      estado: 'abierta',
      reportanteRol: 'cliente',
      suspensionPreventiva: true,
      vencida: false,
      duplicada: false,
    });
    // Plazo de respuesta de 2 h.
    const plazo = new Date(inc.responderAntes).getTime() - antes;
    expect(plazo).toBeGreaterThan(2 * HORA - MIN);
    expect(plazo).toBeLessThanOrEqual(2 * HORA + MIN);

    // Reenviar desde el teléfono no duplica.
    const rep = await pedir('POST', `/turnos/${turnoId}/incidencias`, 'ana', {
      tipo: 'acoso',
      descripcion: 'Comentarios ofensivos y fuera de lugar durante el servicio.',
      idLocal: 'tel-ana-incid-0001',
    });
    expect(rep.json()).toMatchObject({ id: inc.id, duplicada: true });
    expect((await pool.query('SELECT 1 FROM incidencia WHERE turno_id = $1', [turnoId])).rowCount).toBe(1);

    // Suspensión preventiva inmediata de la prestadora.
    expect(await estadoPrestadora('mayra')).toEqual({
      estado: 'suspendido',
      motivo_estado: `suspension_preventiva:${inc.id}`,
    });

    // Alerta en el monitor y aviso urgente por push y SMS a cada coordinador, una sola vez.
    const alerta = await pool.query(`SELECT tipo FROM alerta_operaciones WHERE referencia = $1`, [inc.id]);
    expect(alerta.rows).toEqual([{ tipo: 'incidencia_critica' }]);
    const avisos = await pool.query(
      `SELECT usuario_id, canal, evento FROM notificacion WHERE clave = $1 ORDER BY usuario_id, canal`,
      [`incidencia:${inc.id}`],
    );
    expect(avisos.rowCount).toBe(4);
    expect(new Set(avisos.rows.map((a) => a.usuario_id))).toEqual(new Set([id.coord, id.coord2]));
    expect(new Set(avisos.rows.map((a) => a.canal))).toEqual(new Set(['push', 'sms']));
    expect(avisos.rows.every((a) => a.evento === 'emergencia')).toBe(true);

    // Descripción cifrada en la base.
    const fila = await pool.query('SELECT descripcion_cifrada FROM incidencia WHERE id = $1', [inc.id]);
    expect(fila.rows[0].descripcion_cifrada).toMatch(/^e24c1\./);
    expect(JSON.stringify(fila.rows)).not.toContain('ofensivos');

    // La coordinación la ve primero en la lista de abiertas; la prestadora y la clienta no listan.
    expect((await pedir('GET', '/incidencias', 'ana')).statusCode).toBe(403);
    const lista = (await pedir('GET', '/incidencias?abiertas=1', 'coord')).json();
    expect(lista[0]).toMatchObject({
      id: inc.id,
      gravedad: 'critica',
      descripcion: expect.stringContaining('ofensivos'),
    });

    // La coordinación la toma (primera respuesta dentro del plazo) y reúne evidencias.
    const tomada = (await pedir('POST', `/incidencias/${inc.id}/tomar`, 'coord')).json();
    expect(tomada).toMatchObject({ estado: 'en_revision', vencida: false });
    expect(tomada.primeraRespuestaEn).not.toBeNull();
    expect(
      (await pedir('POST', `/incidencias/${inc.id}/evidencias`, 'coord', { tipo: 'chat', referencia: turnoId }))
        .statusCode,
    ).toBe(201);
    expect(
      (
        await pedir('POST', `/incidencias/${inc.id}/evidencias`, 'coord', {
          tipo: 'nota',
          nota: 'Llamada a la clienta: confirma los hechos. Llamada a la prestadora: lo niega.',
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (await pedir('POST', `/incidencias/${inc.id}/evidencias`, 'coord', { tipo: 'checkin', referencia: 'x' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await pedir('POST', `/incidencias/${inc.id}/evidencias`, 'mayra', { tipo: 'nota', nota: 'yo' })).statusCode,
    ).toBe(403);

    // Quien reportó ve su incidencia sin las evidencias internas; la prestadora acusada, no.
    const suya = (await pedir('GET', `/incidencias/${inc.id}`, 'ana')).json();
    expect(suya.evidencias).toBeUndefined();
    expect(suya.estado).toBe('en_revision');
    // pertenencia: GET /incidencias/:id
    expect((await pedir('GET', `/incidencias/${inc.id}`, 'mayra')).statusCode).toBe(403);
    const completa = (await pedir('GET', `/incidencias/${inc.id}`, 'coord')).json();
    expect(completa.evidencias).toHaveLength(2);
    expect(completa.evidencias[1].nota).toContain('lo niega');

    // Resolución: suspensión (se mantiene). No se puede resolver dos veces.
    const res = await pedir('POST', `/incidencias/${inc.id}/resolver`, 'coord', {
      resolucion: 'suspension',
      nota: 'Hechos confirmados por la familia; suspensión de 30 días.',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ estado: 'resuelta', resolucion: 'suspension' });
    expect((await estadoPrestadora('mayra')).estado).toBe('suspendido');
    expect(
      (await pedir('POST', `/incidencias/${inc.id}/resolver`, 'coord', { resolucion: 'baja', nota: 'otra vez' }))
        .statusCode,
    ).toBe(409);
    expect(
      (await pedir('POST', `/incidencias/${inc.id}/evidencias`, 'coord', { tipo: 'nota', nota: 'tarde' })).statusCode,
    ).toBe(409);

    // Todo auditado.
    const aud = await pool.query(`SELECT accion FROM auditoria WHERE entidad = 'incidencia' AND entidad_id = $1`, [
      inc.id,
    ]);
    expect(aud.rows.map((a) => a.accion)).toEqual(
      expect.arrayContaining([
        'incidencia_reportada',
        'incidencia_tomada',
        'incidencia_evidencia',
        'incidencia_leida',
        'incidencia_resuelta:suspension',
      ]),
    );
    expect(sid).toBeTruthy();
  });

  it('SOS: alerta inmediata a la coordinación, números de emergencia y sin duplicar', async () => {
    const { turnoId } = await turno('yanet', -30);
    const r = await pedir('POST', `/turnos/${turnoId}/sos`, 'yanet', {
      idLocal: 'tel-yanet-sos-0001',
      ubicacion: { lat: 23.14, lon: -82.38 },
    });
    expect(r.statusCode).toBe(201);
    const sos = r.json();
    expect(sos).toMatchObject({
      tipo: 'sos',
      gravedad: 'critica',
      reportanteRol: 'prestador',
      suspensionPreventiva: false,
    });
    expect(sos.emergencias.numeros.map((n: { numero: string }) => n.numero)).toEqual(['104', '105', '106']);
    expect(sos.emergencias.verificados).toBe(false);
    const alerta = await pool.query(`SELECT tipo FROM alerta_operaciones WHERE referencia = $1`, [sos.id]);
    expect(alerta.rows).toEqual([{ tipo: 'sos' }]);
    const avisos = await pool.query(`SELECT canal FROM notificacion WHERE clave = $1`, [`incidencia:${sos.id}`]);
    expect(avisos.rowCount).toBe(4);
    // El SOS no suspende a nadie.
    expect((await estadoPrestadora('yanet')).estado).toBe('aprobado');
    // Pulsar otra vez (misma clave) no duplica ni manda más avisos.
    const otra = await pedir('POST', `/turnos/${turnoId}/sos`, 'yanet', { idLocal: 'tel-yanet-sos-0001' });
    expect(otra.json()).toMatchObject({ id: sos.id, duplicada: true });
    expect(
      (await pool.query(`SELECT 1 FROM notificacion WHERE clave LIKE 'incidencia:%' AND referencia IS NOT NULL`))
        .rowCount,
    ).toBe(8);
    // La clienta también tiene SOS; otra clienta y la coordinación no.
    expect((await pedir('POST', `/turnos/${turnoId}/sos`, 'ana', {})).statusCode).toBe(201);
    // pertenencia: POST /turnos/:id/sos
    expect((await pedir('POST', `/turnos/${turnoId}/sos`, 'otro', {})).statusCode).toBe(403);
    expect((await pedir('POST', `/turnos/${turnoId}/sos`, 'coord', {})).statusCode).toBe(403);
    expect((await pedir('GET', '/emergencias/numeros', 'ana')).json().numeros).toHaveLength(3);
    expect((await pedir('GET', '/emergencias/numeros')).statusCode).toBe(401);
  });

  it('incidencia normal (24 h), vencida sin respuesta, y acoso reportado por la prestadora con resolución que levanta la suspensión', async () => {
    const { turnoId } = await turno('yanet', -120);
    const servicio = app.get(IncidenciasServicio);
    const yoAna = { usuarioId: id.ana!, roles: ['cliente'] } as never;
    const hace = Date.now() - 25 * HORA;
    const normal = await servicio.reportar(
      yoAna,
      turnoId,
      { tipo: 'cobro', descripcion: 'Me pidió dinero extra.' },
      hace,
    );
    expect(normal).toMatchObject({ gravedad: 'normal', suspensionPreventiva: false });
    expect(new Date(normal.responderAntes).getTime() - hace).toBe(24 * HORA);
    // Sin alerta ni avisos para una normal.
    expect((await pool.query(`SELECT 1 FROM alerta_operaciones WHERE referencia = $1`, [normal.id])).rowCount).toBe(0);
    const lista = (await pedir('GET', `/incidencias?turnoId=${turnoId}`, 'soporte')).json();
    expect(lista.find((x: { id: string }) => x.id === normal.id)).toMatchObject({ vencida: true, estado: 'abierta' });

    // La prestadora reporta acoso de la clienta: suspensión preventiva de la cuenta de la clienta.
    const r = await pedir('POST', `/turnos/${turnoId}/incidencias`, 'yanet', {
      tipo: 'acoso',
      descripcion: 'Insultos repetidos al llegar.',
    });
    const inc = r.json();
    expect(inc).toMatchObject({ reportanteRol: 'prestador', suspensionPreventiva: true });
    expect((await pool.query('SELECT estado FROM usuario WHERE id = $1', [id.ana])).rows[0].estado).toBe('suspendido');
    // Tipo fuera de lista, texto vacío y turno ajeno.
    expect(
      (await pedir('POST', `/turnos/${turnoId}/incidencias`, 'yanet', { tipo: 'robo', descripcion: 'xxx' })).statusCode,
    ).toBe(400);
    // pertenencia: POST /turnos/:id/incidencias
    expect(
      (await pedir('POST', `/turnos/${turnoId}/incidencias`, 'otro', { tipo: 'cobro', descripcion: 'xxx' })).statusCode,
    ).toBe(403);
    // Investigada: sin acción → se levanta la suspensión.
    const res = await pedir('POST', `/incidencias/${inc.id}/resolver`, 'coord', {
      resolucion: 'sin_accion',
      nota: 'Malentendido aclarado con las dos partes.',
    });
    expect(res.json()).toMatchObject({ estado: 'resuelta', resolucion: 'sin_accion' });
    expect((await pool.query('SELECT estado FROM usuario WHERE id = $1', [id.ana])).rows[0].estado).toBe('activo');
  });
  it('calificaciones mutuas: ocultas hasta que califican los dos, nota baja a revisión y media publicada', async () => {
    const { turnoId } = await turno('yanet', -13 * 60, 'completado');
    // Turno sin completar: no se califica.
    const abierto = await turno('yanet', -60, 'en_curso');
    expect((await pedir('POST', `/turnos/${abierto.turnoId}/calificacion`, 'ana', { nota: 5 })).statusCode).toBe(409);

    const r1 = await pedir('POST', `/turnos/${turnoId}/calificacion`, 'ana', {
      nota: 5,
      etiquetas: ['puntual', 'amable'],
      comentario: 'Muy atenta con mi madre.',
    });
    expect(r1.statusCode).toBe(201);
    expect(r1.json()).toMatchObject({ revision: false, propia: { nota: 5, publicada: false }, recibida: null });
    // La prestadora aún no ve la nota que recibió.
    const vista = (await pedir('GET', `/turnos/${turnoId}/calificacion`, 'yanet')).json();
    expect(vista).toMatchObject({ recibida: null, recibidaPendiente: true, puedeCalificar: true });
    // No se califica dos veces, ni con etiquetas de la otra parte, ni un turno ajeno.
    expect((await pedir('POST', `/turnos/${turnoId}/calificacion`, 'ana', { nota: 4 })).statusCode).toBe(409);
    expect(
      (await pedir('POST', `/turnos/${turnoId}/calificacion`, 'yanet', { nota: 4, etiquetas: ['puntual'] })).statusCode,
    ).toBe(400);
    // pertenencia: POST /turnos/:id/calificacion
    expect((await pedir('POST', `/turnos/${turnoId}/calificacion`, 'otro', { nota: 4 })).statusCode).toBe(403);
    // pertenencia: GET /turnos/:id/calificacion
    expect([403, 404]).toContain((await pedir('GET', `/turnos/${turnoId}/calificacion`, 'otro')).statusCode);
    expect((await pedir('POST', `/turnos/${turnoId}/calificacion`, 'ana', { nota: 6 })).statusCode).toBe(400);

    // La prestadora califica con nota baja: se publican las dos y la suya abre revisión.
    const r2 = await pedir('POST', `/turnos/${turnoId}/calificacion`, 'yanet', {
      nota: 2,
      etiquetas: ['trato_dificil'],
      comentario: 'Gritos al llegar.',
    });
    expect(r2.json()).toMatchObject({ revision: true, recibida: { nota: 5, publicada: true } });
    const deAna = (await pedir('GET', `/turnos/${turnoId}/calificacion`, 'ana')).json();
    expect(deAna.recibida).toMatchObject({ nota: 2, etiquetas: ['trato_dificil'], publicada: true });
    // La media de la prestadora cuenta solo lo publicado.
    const media = await pool.query('SELECT calificacion_media FROM prestador WHERE usuario_id = $1', [id.yanet]);
    expect(Number(media.rows[0].calificacion_media)).toBe(5);

    // Revisión de la coordinación.
    expect((await pedir('GET', '/calificaciones/revision', 'ana')).statusCode).toBe(403);
    const pendientes = (await pedir('GET', '/calificaciones/revision', 'coord')).json();
    const baja = pendientes.find((x: { nota: number }) => x.nota === 2);
    expect(baja).toMatchObject({ autorRol: 'prestador', comentario: 'Gritos al llegar.', revision: 'pendiente' });
    expect(
      (await pedir('POST', `/calificaciones/${baja.id}/revisar`, 'coord', { nota: 'Hablado con la familia.' })).json(),
    ).toMatchObject({ revision: 'revisada' });
    expect((await pedir('POST', `/calificaciones/${baja.id}/revisar`, 'coord', { nota: 'otra vez' })).statusCode).toBe(
      409,
    );
    expect((await pedir('GET', '/calificaciones/etiquetas', 'ana')).json().cliente).toContain('puntual');
  });

  it('calificaciones: a los 7 días se publica sola y después ya no se puede calificar', async () => {
    const { turnoId } = await turno('mayra', -13 * 60, 'completado');
    const cal = app.get(CalificacionesServicio);
    const r = await pedir('POST', `/turnos/${turnoId}/calificacion`, 'ana', { nota: 4 });
    expect(r.json().propia.publicada).toBe(false);
    expect((await cal.publicarVencidas(Date.now() + 6 * 24 * HORA)).publicadas).toBe(0);
    expect((await cal.publicarVencidas(Date.now() + 8 * 24 * HORA)).publicadas).toBeGreaterThanOrEqual(1);
    const vista = (await pedir('GET', `/turnos/${turnoId}/calificacion`, 'mayra')).json();
    expect(vista.recibida).toMatchObject({ nota: 4, publicada: true });
    const media = await pool.query('SELECT calificacion_media FROM prestador WHERE usuario_id = $1', [id.mayra]);
    expect(Number(media.rows[0].calificacion_media)).toBe(4);
    const yoMayra = { usuarioId: id.mayra!, roles: ['prestador'] } as never;
    await expect(
      cal.calificar(yoMayra, turnoId, { nota: 5, etiquetas: [] }, Date.now() + 8 * 24 * HORA),
    ).rejects.toMatchObject({ response: { error: 'plazo_calificacion_vencido' } });
  });
});
