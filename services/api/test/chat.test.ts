import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { instanteHabana, localHabana, sumarDias } from '@e24/config';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { ChatServicio, turnoAbierto } from '../src/chat/chat.servicio';
import { MARCA_OCULTO, detectarContacto, ocultarContacto } from '../src/chat/filtro';
import { leerEntorno } from '../src/config/entorno';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const MIN = 60_000;
const HORA = 60 * MIN;

describe('filtro anti-contacto: batería de evasiones', () => {
  const teléfonos = [
    'mi cel es 53551234',
    'llama al +53 5 555 1234',
    'llama al +5355551234',
    '5 3 5 5 1 2 3 4',
    '53.55.12.34',
    '53-55-12-34',
    '(53) 5555-1234',
    '5355_12_34',
    '535S1234', // S por 5
    '5355O1234', // O por 0
    '53 55 l2 34', // l por 1
    '5 o 5 5 1 2 3 4 5', // «o» suelta entre cifras
    'cinco tres cinco cinco uno dos tres cuatro',
    'five three five five one two three four',
    'cinco 3 cinco 5 uno 2 tres 4',
    'fijo 7 832 1234',
    'Miami: 1 305 555 0101',
    '0053 5 2345678',
  ];
  it.each(teléfonos)('oculta el teléfono en «%s»', (texto) => {
    const d = detectarContacto(texto);
    expect(d.tipos).toContain('telefono');
    expect(ocultarContacto(texto).texto).toContain(MARCA_OCULTO);
    // Tras ocultar no queda ninguna secuencia de 8 cifras.
    expect(detectarContacto(ocultarContacto(texto).texto).tipos).not.toContain('telefono');
  });

  const emails = [
    'escribe a pepe.perez@gmail.com',
    'pepe arroba nauta punto cu',
    'pepe (at) yahoo (dot) com',
    'pepe [at] outlook [dot] es',
    'PEPE @ HOTMAIL . COM',
    'maria_l+cuba@correo.example.org',
  ];
  it.each(emails)('oculta el email en «%s»', (texto) => {
    const d = detectarContacto(texto);
    expect(d.tipos.some((x) => x === 'email' || x === 'frase')).toBe(true);
    expect(ocultarContacto(texto).texto).toContain(MARCA_OCULTO);
  });

  const frases = [
    'escríbeme por WhatsApp',
    'mándame un wasap',
    'te escribo por guasap',
    'búscame en w h a t s a p p',
    'W.H.A.T.S.A.P.P',
    'wh4ts4pp',
    'estoy en t3l3gram',
    'tengo IMO',
    'agrégame en Facebook',
    'wa.me/5355551234',
    'Mi número te lo doy después',
    'pásame tu teléfono',
    'llámame al fijo',
    'mejor lo arreglamos por fuera',
    'fuera de la app sale más barato',
    'sin la comisión te cobro menos',
    'págame directo',
    'call me at home',
    'text me',
    'what is your number?',
    "let's do it off the app",
    'outside the app is cheaper',
    'pay me directly',
    'no fees if we skip the platform',
  ];
  it.each(frases)('oculta la frase de contacto externo en «%s»', (texto) => {
    const d = detectarContacto(texto);
    expect(d.tipos.length).toBeGreaterThan(0);
    expect(ocultarContacto(texto).texto).toContain(MARCA_OCULTO);
  });

  const normales = [
    'Llego a las 7:30, ¿le parece bien?',
    'La tensión estaba en 120/80 y el pulso en 72.',
    'El turno es el 11/12/2026 de 8 a 20 horas.',
    'Nos vemos el 2026-12-11 a las 8.',
    'Tomó 2 o 3 cucharadas de sopa.',
    'Vivo en el 5to piso, apartamento 5B.',
    'La glucemia dio 110 mg/dL a las 10 pm.',
    'Gracias, cualquier cosa me escribe por aquí.',
    'Estaba de buen ánimo y durmió bien.',
    'The visit is at 5 pm, see you then.',
    'Ella estuvo muy animada, último día de la semana.',
    'El pago ya está hecho por la app.',
    'Precio: 25 USD por 12 horas.',
    'Horario: 8:00, 9:00, 10:00 y 11:00',
    'Dosis: 1/2 a las 8, 1/2 a las 20',
  ];
  it.each(normales)('no toca un mensaje normal: «%s»', (texto) => {
    expect(detectarContacto(texto).tipos).toEqual([]);
    expect(ocultarContacto(texto).texto).toBe(texto);
  });

  it('oculta solo lo detectado y conserva el resto del mensaje', () => {
    const r = ocultarContacto('Hola, soy Mayra. Mi número es 5355 1234, llego a las 8.');
    expect(r.tipos).toEqual(['telefono', 'frase']);
    expect(r.texto).toBe(`Hola, soy Mayra. ${MARCA_OCULTO} es ${MARCA_OCULTO}, llego a las 8.`);
  });

  it('el chat y la dirección se abren con la asignación y se cierran 24 h después', () => {
    const fin = new Date(Date.parse('2026-12-11T20:00:00Z'));
    const base = { prestador_id: 'p', estado: 'asignado', fin, checkout_en: null };
    expect(turnoAbierto(base, fin.getTime() - 10 * HORA)).toBe(true);
    expect(turnoAbierto({ ...base, prestador_id: null, estado: 'pendiente' }, fin.getTime() - HORA)).toBe(false);
    expect(turnoAbierto({ ...base, estado: 'cancelado' }, fin.getTime() - HORA)).toBe(false);
    expect(turnoAbierto({ ...base, estado: 'completado' }, fin.getTime() + 23 * HORA)).toBe(true);
    expect(turnoAbierto({ ...base, estado: 'completado' }, fin.getTime() + 25 * HORA)).toBe(false);
    const checkout = new Date(fin.getTime() - 2 * HORA);
    expect(
      turnoAbierto({ ...base, estado: 'completado', checkout_en: checkout }, checkout.getTime() + 24.5 * HORA),
    ).toBe(false);
  });
});

describe.skipIf(!url)('chat por turno (con Postgres)', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let chat: ChatServicio;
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

  /** Turno de 12 h de `quien` (o sin nadie) en el estado dado, que empieza dentro de `enMin` minutos. */
  async function turno(quien: string | null, enMin: number, estado = 'asignado') {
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

  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 20 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
    const entorno = leerEntorno({ NODE_ENV: 'test', DATABASE_URL: url!, E24_SECRETO_JWT: 'a'.repeat(48) });
    app = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    chat = app.get(ChatServicio);
    await app.get(ConfiguracionServicio).sembrar();
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    await usuario('ana', ['cliente']);
    await usuario('otro', ['cliente']);
    await usuario('coord', ['coordinador']);
    for (const n of ['mayra', 'yanet']) await prestadora(n);
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', { nombre: 'Caridad', sexo: 'mujer', salud: { movilidad: 'encamado' } })
    ).json().id;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('criterio: oculta el contacto con aviso, registra el intento sin sancionar y no duplica al reenviar', async () => {
    const { turnoId } = await turno('mayra', 120);
    const r1 = await pedir('POST', `/turnos/${turnoId}/chat`, 'mayra', {
      texto: 'Hola, soy Mayra. Mi cel es 5 3 5 5 l 2 3 4, escríbeme por wasap',
      idLocal: 'tel-mayra-chat-0001',
    });
    expect(r1.statusCode).toBe(201);
    const m1 = r1.json();
    expect(m1.oculto).toBe(true);
    expect(m1.texto).not.toMatch(/5\s?3\s?5\s?5/);
    expect(m1.texto).not.toMatch(/wasap/i);
    expect(m1.texto).toContain('Hola, soy Mayra.');
    expect(m1.aviso).toContain('ocultamos');

    // El teléfono no recibió la respuesta y lo manda otra vez: mismo mensaje, un solo intento.
    const r2 = await pedir('POST', `/turnos/${turnoId}/chat`, 'mayra', {
      texto: 'Hola, soy Mayra. Mi cel es 5 3 5 5 l 2 3 4, escríbeme por wasap',
      idLocal: 'tel-mayra-chat-0001',
    });
    expect(r2.json()).toMatchObject({ id: m1.id, duplicado: true, oculto: true });

    const ok = await pedir('POST', `/turnos/${turnoId}/chat`, 'ana', {
      texto: 'Perfecta, la esperamos a las 8. Está en el 5to piso.',
      idioma: 'en',
    });
    expect(ok.json()).toMatchObject({ oculto: false, aviso: null, autorRol: 'cliente' });
    const en = await pedir('POST', `/turnos/${turnoId}/chat`, 'ana', { texto: 'call me at home', idioma: 'en' });
    expect(en.json().aviso).toContain('we hid');

    // La clienta ve el texto ya filtrado: nunca el original.
    const lista = (await pedir('GET', `/turnos/${turnoId}/chat`, 'ana')).json();
    expect(lista.puedeEscribir).toBe(true);
    expect(lista.mensajes).toHaveLength(3);
    expect(lista.mensajes[0]).toMatchObject({ autorRol: 'prestador', propio: false, oculto: true });
    expect(JSON.stringify(lista)).not.toContain('wasap');
    // Cifrado en la base.
    const filas = await pool.query('SELECT texto_cifrado, original_cifrado FROM chat_mensaje WHERE id = $1', [m1.id]);
    expect(JSON.stringify(filas.rows)).not.toContain('Mayra');

    // Registro del intento, sin sanción: la prestadora sigue aprobada y puede seguir escribiendo.
    const intentos = await pool.query('SELECT usuario_id, tipos FROM chat_intento_contacto WHERE turno_id = $1', [
      turnoId,
    ]);
    expect(intentos.rows).toEqual(expect.arrayContaining([{ usuario_id: id.mayra, tipos: ['telefono', 'frase'] }]));
    expect(intentos.rowCount).toBe(2);
    const p = await pool.query('SELECT estado FROM prestador WHERE usuario_id = $1', [id.mayra]);
    expect(p.rows[0].estado).toBe('aprobado');

    // La coordinación ve el original como evidencia (y queda en la auditoría); los demás no.
    expect((await pedir('GET', '/chat/intentos', 'mayra')).statusCode).toBe(403);
    const ev = (await pedir('GET', `/chat/intentos?usuarioId=${id.mayra}`, 'coord')).json();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ tipos: ['telefono', 'frase'], intentosDelUsuario: 1, autorRol: 'prestador' });
    expect(ev[0].original).toContain('5 3 5 5 l 2 3 4');
    const aud = await pool.query(`SELECT 1 FROM auditoria WHERE accion = 'chat_intentos_leidos' AND actor = $1`, [
      id.coord,
    ]);
    expect(aud.rowCount).toBe(1);
  });

  it('solo escriben la clienta, la prestadora del turno y la coordinación; se cierra 24 h después', async () => {
    const { turnoId } = await turno('mayra', 120);
    // pertenencia: POST /turnos/:id/chat
    expect((await pedir('POST', `/turnos/${turnoId}/chat`, 'yanet', { texto: 'hola' })).statusCode).toBe(403);
    // pertenencia: GET /turnos/:id/chat
    expect((await pedir('GET', `/turnos/${turnoId}/chat`, 'otro')).statusCode).toBe(403);
    expect((await pedir('GET', `/turnos/${turnoId}/chat`)).statusCode).toBe(401);
    expect((await pedir('POST', `/turnos/${turnoId}/chat`, 'ana', { texto: '  ' })).statusCode).toBe(400);
    // Un identificador mal formado no puede existir: 400 sin repetir el valor (D-72).
    expect((await pedir('GET', '/turnos/no-es-uuid/chat', 'ana')).statusCode).toBe(400);
    const c = await pedir('POST', `/turnos/${turnoId}/chat`, 'coord', { texto: 'Coordinación: todo listo.' });
    expect(c.json().autorRol).toBe('coordinacion');

    // Sin nadie asignado todavía, ni la clienta escribe.
    const libre = await turno(null, 120, 'pendiente');
    expect((await pedir('POST', `/turnos/${libre.turnoId}/chat`, 'ana', { texto: 'hola' })).json().error).toBe(
      'chat_cerrado',
    );

    // Terminado hace 25 h: se lee, pero ya no se escribe (la coordinación sí).
    const viejo = await turno('mayra', -37 * 60, 'completado');
    await chat.enviar(
      { usuarioId: id.mayra!, roles: ['prestador'] } as never,
      viejo.turnoId,
      { texto: 'Gracias por todo' },
      viejo.inicio + 12 * HORA,
    );
    const r = await pedir('POST', `/turnos/${viejo.turnoId}/chat`, 'mayra', { texto: 'hola otra vez' });
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('chat_cerrado');
    const l = (await pedir('GET', `/turnos/${viejo.turnoId}/chat`, 'mayra')).json();
    expect(l).toMatchObject({ puedeEscribir: false });
    expect(l.mensajes).toHaveLength(1);
    expect((await pedir('POST', `/turnos/${viejo.turnoId}/chat`, 'coord', { texto: '¿Todo bien?' })).statusCode).toBe(
      201,
    );

    // Si la sustituyen, la prestadora anterior pierde el acceso.
    await pool.query('UPDATE turno SET prestador_id = $2 WHERE id = $1', [turnoId, id.yanet]);
    expect((await pedir('GET', `/turnos/${turnoId}/chat`, 'mayra')).statusCode).toBe(403);
    expect((await pedir('GET', `/turnos/${turnoId}/chat`, 'yanet')).json().mensajes).toHaveLength(1);
  });

  it('la dirección del paciente solo la ve la prestadora del turno, desde la asignación hasta 24 h después', async () => {
    const { turnoId } = await turno('mayra', 120);
    const d = await pedir('GET', `/prestadores/yo/turnos/${turnoId}/direccion`, 'mayra');
    expect(d.statusCode).toBe(200);
    expect(d.json().direccion).toContain('Línea');
    // pertenencia: GET /prestadores/yo/turnos/:id/direccion
    expect((await pedir('GET', `/prestadores/yo/turnos/${turnoId}/direccion`, 'yanet')).statusCode).toBe(403);
    expect((await pedir('GET', `/prestadores/yo/turnos/${turnoId}/direccion`, 'ana')).statusCode).toBe(403);

    const viejo = await turno('mayra', -37 * 60, 'completado');
    const fuera = await pedir('GET', `/prestadores/yo/turnos/${viejo.turnoId}/direccion`, 'mayra');
    expect(fuera.statusCode).toBe(403);
    expect(fuera.json().error).toBe('direccion_fuera_de_plazo');
    const reciente = await turno('mayra', -14 * 60, 'completado');
    expect((await pedir('GET', `/prestadores/yo/turnos/${reciente.turnoId}/direccion`, 'mayra')).statusCode).toBe(200);
    const cancelado = await turno('mayra', 120, 'cancelado');
    expect((await pedir('GET', `/prestadores/yo/turnos/${cancelado.turnoId}/direccion`, 'mayra')).statusCode).toBe(403);
  });
});
