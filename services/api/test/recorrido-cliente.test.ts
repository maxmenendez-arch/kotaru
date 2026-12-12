// Criterio de F1-31: «Recorrido completo en prueba de extremo a extremo». Una clienta pide, paga con
// la pasarela simulada, una prestadora acepta, llega con el código, hablan por el chat, anota la
// bitácora, sale, la clienta confirma, se califican las dos y la clienta vuelve a pedir a la misma
// persona. Todo contra la API real con Postgres; lo único simulado es el paso de las 12 horas.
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
import { PROVEEDOR_PAGO } from '../src/pagos/proveedor';
import type { ProveedorPagoSimulado } from '../src/pagos/simulado';

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('recorrido de la clienta de extremo a extremo (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let pasarela: ProveedorPagoSimulado;
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};

  const pedir = (method: 'GET' | 'POST', ruta: string, quien?: string, payload?: object, clave?: string) =>
    app.inject({
      method,
      url: `/api/v1${ruta}`,
      payload,
      headers: {
        ...(quien ? { authorization: `Bearer ${t[quien]}` } : {}),
        ...(clave ? { 'idempotency-key': clave } : {}),
      },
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
    for (let dia = 1; dia <= 7; dia++)
      await pool.query(
        `INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, '08:00', '08:00')`,
        [id[nombre], dia],
      );
  }

  const estadoSolicitud = async (sid: string) =>
    (await pool.query<{ estado: string }>('SELECT estado FROM solicitud WHERE id = $1', [sid])).rows[0]!.estado;
  const ofertaPendiente = async (sid: string) =>
    (
      await pool.query<{ id: string; prestador_id: string }>(
        `SELECT o.id, o.prestador_id FROM oferta o JOIN turno t ON t.id = o.turno_id
          WHERE t.solicitud_id = $1 AND o.respuesta IS NULL`,
        [sid],
      )
    ).rows[0];

  /** Pide un turno de 12 h dentro de `dias` días a las 20:00, lo confirma y lo paga con la pasarela simulada. */
  async function pedirYPagar(dias: number, extra: object = {}) {
    const r = await pedir('POST', '/solicitudes', 'ana', {
      pacienteId: id.paciente,
      servicio: 'cuidados_basicos_enfermeria',
      modalidad: 'turno_12',
      inicio: new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, dias), 20)).toISOString(),
      lugar: {
        tipo: 'domicilio',
        direccion: { calle: 'Línea', numero: '502', municipio: 'Plaza de la Revolución', provincia: 'La Habana' },
      },
      preferenciaSexo: 'mujer',
      formaPago: 'tarjeta',
      ...extra,
    });
    expect(r.statusCode).toBe(201);
    const sid = r.json().id as string;
    expect((await pedir('POST', `/solicitudes/${sid}/confirmar`, 'ana')).json()).toMatchObject({
      estado: 'pendiente_pago',
    });
    const enlace = (await pedir('POST', `/solicitudes/${sid}/pago`, 'ana')).json();
    expect(enlace.url).toMatch(/\/api\/v1\/pagos\/simulado\/sim_/);
    // La clienta paga en la pasarela; el pago vale por la notificación firmada del servidor.
    const n = (await pasarela.simularResultado(enlace.url.split('/').pop(), 'pagado'))!;
    const aviso = await app.inject({
      method: 'POST',
      url: '/api/v1/pagos/notificacion/simulado',
      payload: n.cuerpo,
      headers: n.cabeceras,
    });
    expect(aviso.json()).toMatchObject({ resultado: 'cobrado' });
    expect((await pedir('GET', `/pagos/${enlace.pagoId}`, 'ana')).json()).toEqual({
      pagoId: enlace.pagoId,
      estado: 'cobrado',
      tipo: 'servicio',
      turnoId: null,
      solicitudId: sid,
    });
    return sid;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pasarela = app.get(PROVEEDOR_PAGO);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('otro', ['cliente']);
    await prestadora('mayra');
    id.paciente = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('pedir, pagar, atender, cerrar, calificar y volver a pedir', async () => {
    // 1. Pedir y pagar: con el cobro confirmado se busca persona y se ofrece a una.
    const sid = await pedirYPagar(3);
    const oferta = await ofertaPendiente(sid);
    expect(oferta?.prestador_id).toBe(id.mayra);
    expect((await pedir('GET', '/ofertas', 'mayra')).json()).toHaveLength(1);

    // 2. Mayra acepta: la clienta ve su ficha pública, sin teléfono ni email.
    expect((await pedir('POST', `/ofertas/${oferta!.id}/aceptar`, 'mayra')).statusCode).toBe(200);
    expect(await estadoSolicitud(sid)).toBe('asignada');
    let det = (await pedir('GET', `/solicitudes/${sid}`, 'ana')).json();
    const turnoId = det.turnos[0].id as string;
    expect(det.pacienteId).toBe(id.paciente);
    expect(det.turnos[0].prestador).toMatchObject({ nombre: 'mayra', tipo: 'enfermeria', calificacionMedia: null });
    expect(JSON.stringify(det)).not.toMatch(/telefono|email|@e24/);

    // 3. Llega la hora (se adelanta el turno a ahora): la clienta le da el código y Mayra entra.
    await pool.query(
      `UPDATE turno SET inicio = now() - interval '5 minutes', fin = now() + interval '715 minutes' WHERE id = $1`,
      [turnoId],
    );
    const codigo = (await pedir('GET', `/turnos/${turnoId}/codigo-checkin`, 'ana')).json().codigo as string;
    expect(codigo).toMatch(/^[0-9]{4}$/);
    const entrada = await pedir(
      'POST',
      `/prestadores/yo/turnos/${turnoId}/checkin`,
      'mayra',
      { codigo, ubicacion: { lat: 23.1365, lon: -82.3966, precision: 25 } },
      'recorrido-checkin-01',
    );
    expect(entrada.json()).toMatchObject({ estado: 'en_curso' });

    // 4. Hablan por el chat del turno; el teléfono se oculta.
    expect(
      (
        await pedir('POST', `/turnos/${turnoId}/chat`, 'ana', {
          texto: 'Gracias por venir, la llave está con la vecina.',
        })
      ).statusCode,
    ).toBe(201);
    const oculto = await pedir('POST', `/turnos/${turnoId}/chat`, 'mayra', {
      texto: 'De nada. Mi número es 5 3 5 5 1 2 3 4',
      idLocal: 'recorrido-chat-0001',
    });
    expect(oculto.statusCode).toBe(201);
    const chat = JSON.stringify((await pedir('GET', `/turnos/${turnoId}/chat`, 'ana')).json());
    expect(chat).toContain('la llave está con la vecina');
    expect(chat).not.toContain('5 3 5 5');

    // 5. Mayra anota la bitácora; la clienta la ve con el aviso y descarga el PDF.
    const bit = await pedir('POST', '/prestadores/yo/bitacora', 'mayra', {
      entradas: [{ idLocal: 'recorrido-bit-0001', turnoId, tipo: 'nota', datos: { texto: 'Durmió la siesta.' } }],
    });
    expect(bit.json().resultados[0].estado).toBe('creada');
    const vista = (await pedir('GET', `/pacientes/${id.paciente}/bitacora?solicitudId=${sid}`, 'ana')).json();
    expect(vista.aviso).toBeTruthy();
    expect(JSON.stringify(vista)).toContain('Durmió la siesta.');
    const pdf = await pedir('GET', `/pacientes/${id.paciente}/bitacora/pdf?solicitudId=${sid}`, 'ana');
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // 6. Pasan las 12 horas: Mayra sale y la clienta confirma que todo salió bien.
    await pool.query(
      `UPDATE turno SET inicio = inicio - interval '12 hours', fin = fin - interval '12 hours',
                        checkin_en = checkin_en - interval '12 hours' WHERE id = $1`,
      [turnoId],
    );
    const salida = await pedir(
      'POST',
      `/prestadores/yo/turnos/${turnoId}/checkout`,
      'mayra',
      { resumen: 'Turno tranquilo. Comió bien y durmió.' },
      'recorrido-checkout-1',
    );
    expect(salida.json()).toMatchObject({ estado: 'completado' });
    expect(
      (await pedir('POST', `/turnos/${turnoId}/confirmar-checkout`, 'ana', { conforme: true })).statusCode,
    ).toBeLessThan(300);
    det = (await pedir('GET', `/solicitudes/${sid}`, 'ana')).json();
    expect(det.turnos[0]).toMatchObject({ estado: 'completado', checkoutConfirmado: true });

    // 7. Se califican las dos; con las dos notas se publican y cuenta en la ficha.
    expect(
      (
        await pedir('POST', `/turnos/${turnoId}/calificacion`, 'ana', {
          nota: 5,
          etiquetas: ['puntual', 'amable'],
          comentario: 'Muy atenta con mi madre.',
        })
      ).statusCode,
    ).toBeLessThan(300);
    expect((await pedir('POST', `/turnos/${turnoId}/calificacion`, 'mayra', { nota: 5 })).statusCode).toBeLessThan(300);
    expect((await pedir('GET', `/turnos/${turnoId}/calificacion`, 'mayra')).json()).toMatchObject({
      recibida: { nota: 5 },
    });
    det = (await pedir('GET', `/solicitudes/${sid}`, 'ana')).json();
    expect(det.turnos[0].prestador).toMatchObject({ calificacionMedia: 5, serviciosCompletados: 1 });

    // 8. Propina (D-57): pago aparte con la pasarela, íntegra a Mayra, una por turno.
    const estadoAntes = await estadoSolicitud(sid);
    const antes = (await pedir('GET', `/turnos/${turnoId}/propina`, 'ana')).json();
    expect(antes).toMatchObject({ propina: null, sePuede: true, sugeridosCentavos: [200, 500, 1000] });
    expect((await pedir('POST', `/turnos/${turnoId}/propina`, 'ana', { importeCentavos: 50 })).statusCode).toBe(422);
    expect((await pedir('POST', `/turnos/${turnoId}/propina`, 'mayra', { importeCentavos: 500 })).statusCode).toBe(403);
    // pertenencia: GET /turnos/:id/propina
    expect([403, 404]).toContain((await pedir('GET', `/turnos/${turnoId}/propina`, 'otro')).statusCode);
    // pertenencia: POST /turnos/:id/propina
    expect([403, 404]).toContain(
      (await pedir('POST', `/turnos/${turnoId}/propina`, 'otro', { importeCentavos: 500 })).statusCode,
    );
    const tip = (await pedir('POST', `/turnos/${turnoId}/propina`, 'ana', { importeCentavos: 500 })).json();
    expect(tip).toMatchObject({ estado: 'pendiente', importeCentavos: 500 });
    // Reintentar con el mismo importe devuelve el mismo enlace.
    expect((await pedir('POST', `/turnos/${turnoId}/propina`, 'ana', { importeCentavos: 500 })).json().pagoId).toBe(
      tip.pagoId,
    );
    const nt = (await pasarela.simularResultado(tip.url.split('/').pop(), 'pagado'))!;
    const avisoTip = await app.inject({
      method: 'POST',
      url: '/api/v1/pagos/notificacion/simulado',
      payload: nt.cuerpo,
      headers: nt.cabeceras,
    });
    expect(avisoTip.json()).toMatchObject({ resultado: 'cobrado' });
    expect((await pedir('GET', `/pagos/${tip.pagoId}`, 'ana')).json()).toMatchObject({
      estado: 'cobrado',
      tipo: 'propina',
      turnoId,
    });
    expect(await estadoSolicitud(sid)).toBe(estadoAntes); // la propina no mueve la solicitud
    const asiento = (
      await pool.query<{ cuenta_id: string; importe_centavos: number }>(
        `SELECT m.cuenta_id, m.importe_centavos::int AS importe_centavos FROM asiento a JOIN movimiento_contable m ON m.asiento_id = a.id
          WHERE a.clave_idempotencia = $1 ORDER BY m.importe_centavos`,
        [`propina:${tip.pagoId}`],
      )
    ).rows;
    expect(asiento).toEqual([
      { cuenta_id: expect.stringContaining(id.mayra!), importe_centavos: -500 },
      { cuenta_id: 'pasarela', importe_centavos: 500 },
    ]);
    expect((await pedir('GET', `/turnos/${turnoId}/propina`, 'ana')).json()).toMatchObject({
      propina: { importeCentavos: 500 },
      sePuede: false,
    });
    expect((await pedir('POST', `/turnos/${turnoId}/propina`, 'ana', { importeCentavos: 200 })).json()).toEqual({
      error: 'propina_ya_dada',
    });

    // 9. «Volver a pedir a Mayra»: aunque haya otra prestadora libre, la oferta va primero a ella.
    await prestadora('yanet');
    const anteriores = (await pedir('GET', '/solicitudes/prestadores-anteriores', 'ana')).json();
    expect(anteriores.map((p: { prestadorId: string }) => p.prestadorId)).toEqual([id.mayra]);
    const otra = await pedirYPagar(4, { favoritoId: id.mayra });
    expect((await ofertaPendiente(otra))?.prestador_id).toBe(id.mayra);
  }, 60_000);
});
