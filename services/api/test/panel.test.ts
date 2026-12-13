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

const url = process.env.DATABASE_URL_PRUEBAS;

describe.skipIf(!url)('panel: monitor, cola y alta por teléfono (con Postgres)', () => {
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
  const dia = (dias: number, hora: number) =>
    new Date(instanteHabana(sumarDias(localHabana(Date.now()).fecha, dias), hora)).toISOString();
  const lugar = {
    tipo: 'domicilio',
    direccion: {
      calle: 'Calle 23',
      entreCalles: ['L', 'M'],
      reparto: 'Vedado',
      municipio: 'Plaza de la Revolución',
      provincia: 'La Habana',
    },
  };
  const solicitud = (cambios: object = {}) => ({
    pacienteId,
    servicio: 'cuidados_basicos_enfermeria',
    modalidad: 'turno_12',
    inicio: dia(3, 9),
    lugar,
    preferenciaSexo: 'indiferente',
    formaPago: 'tarjeta',
    ...cambios,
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
    await pool.query(
      `UPDATE servicio_catalogo SET base_legal = 'Autorización de prueba', activo = true, admite_efectivo = true
        WHERE codigo = 'cuidados_basicos_enfermeria'`,
    );
    const usuarios: Array<[string, string[], boolean, string]> = [
      ['ana', ['cliente'], false, '+5351234567'],
      ['coord', ['coordinador'], true, '+5351234568'],
      ['coordSin2fa', ['coordinador'], false, '+5351234569'],
      ['soporte', ['soporte'], true, '+5351234570'],
      ['enfermera', ['prestador'], false, '+5351234571'],
    ];
    for (const [nombre, roles, mfa, telefono] of usuarios) {
      const r = await pool.query<{ id: string }>('INSERT INTO usuario (roles, telefono) VALUES ($1, $2) RETURNING id', [
        roles,
        telefono,
      ]);
      id[nombre] = r.rows[0]!.id;
      t[nombre] = (await app.get(SesionesServicio).abrir(id[nombre]!, roles as never, { mfa })).acceso;
    }
    await pool.query(
      `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, estado) VALUES ($1, 'Yanet', 'mujer', 'enfermeria', 'aprobado')`,
      [id.enfermera],
    );
    pacienteId = (
      await pedir('POST', '/pacientes', 'ana', {
        nombre: 'Caridad Pérez',
        sexo: 'mujer',
        salud: { movilidad: 'encamado' },
      })
    ).json().id;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('solo el personal con 2FA entra: sin sesión 401, cliente o prestador 403, personal sin 2FA 403 requiere_2fa', async () => {
    const rutas: ['GET' | 'POST', string, object?][] = [
      ['GET', '/panel/monitor'],
      ['GET', '/panel/cola'],
      ['POST', '/panel/clientes/buscar', { destino: '+5351234567' }],
    ];
    for (const [metodo, ruta, cuerpo] of rutas) {
      expect((await pedir(metodo, ruta, undefined, cuerpo)).statusCode).toBe(401);
      expect((await pedir(metodo, ruta, 'ana', cuerpo)).statusCode).toBe(403);
      expect((await pedir(metodo, ruta, 'enfermera', cuerpo)).statusCode).toBe(403);
      const sin2fa = await pedir(metodo, ruta, 'coordSin2fa', cuerpo);
      expect(sin2fa.statusCode).toBe(403);
      expect(sin2fa.json().error).toBe('requiere_2fa');
      expect((await pedir(metodo, ruta, 'coord', cuerpo)).statusCode, ruta).toBe(200);
    }
    const alta = await pedir('POST', '/panel/solicitudes', 'coordSin2fa', {
      clienteId: id.ana,
      motivo: 'llamó la hija',
      solicitud: solicitud(),
    });
    expect(alta.statusCode).toBe(403);
    // Soporte ve el monitor y la cola, pero no da de alta solicitudes.
    expect((await pedir('GET', '/panel/monitor', 'soporte')).statusCode).toBe(200);
    expect(
      (
        await pedir('POST', '/panel/solicitudes', 'soporte', {
          clienteId: id.ana,
          motivo: 'x x x',
          solicitud: solicitud(),
        })
      ).statusCode,
    ).toBe(403);
  });

  it('busca al cliente que llama por su teléfono, con sus personas cuidadas y sin datos de salud', async () => {
    const buscar = (destino: string) => pedir('POST', '/panel/clientes/buscar', 'coord', { destino });
    const r = await buscar('+53 5 123 4567');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({
      id: id.ana,
      telefono: '+5351234567',
      pacientes: [{ id: pacienteId, nombre: 'Caridad Pérez' }],
    });
    expect(JSON.stringify(r.json())).not.toContain('encamado');
    expect((await buscar('+5359999999')).statusCode).toBe(404);
    expect((await buscar('x')).statusCode).toBe(400);
    // El teléfono ya no viaja en la URL: la ruta vieja no existe.
    expect((await pedir('GET', '/panel/clientes?destino=%2B5351234567', 'coord')).statusCode).toBe(404);
    // Un número de personal no es un cliente.
    expect((await buscar('+5351234568')).statusCode).toBe(404);
  });

  it('alta por teléfono: precio del cliente, historial con el coordinador y auditoría; efectivo pasa a buscar', async () => {
    const sinMotivo = await pedir('POST', '/panel/solicitudes', 'coord', { clienteId: id.ana, solicitud: solicitud() });
    expect(sinMotivo.statusCode).toBe(400);

    const tarjeta = await pedir('POST', '/panel/solicitudes', 'coord', {
      clienteId: id.ana,
      motivo: 'llamó la hija desde Madrid',
      solicitud: solicitud(),
    });
    expect(tarjeta.statusCode, tarjeta.body).toBe(201);
    expect(tarjeta.json()).toMatchObject({ estado: 'pendiente_pago' });
    expect(tarjeta.json().precio.totalCentavos).toBeGreaterThan(0);
    const historial = await pool.query(
      'SELECT de, a, actor_tipo, actor_id, motivo FROM transicion_solicitud WHERE solicitud_id = $1 ORDER BY id',
      [tarjeta.json().id],
    );
    expect(historial.rows).toEqual([
      {
        de: null,
        a: 'borrador',
        actor_tipo: 'coordinador',
        actor_id: id.coord,
        motivo: 'creada por teléfono: llamó la hija desde Madrid',
      },
      {
        de: 'borrador',
        a: 'pendiente_pago',
        actor_tipo: 'coordinador',
        actor_id: id.coord,
        motivo: 'resumen leído por teléfono',
      },
    ]);
    const fila = await pool.query('SELECT cliente_id FROM solicitud WHERE id = $1', [tarjeta.json().id]);
    expect(fila.rows[0].cliente_id).toBe(id.ana);
    // El cliente la ve en su lista para pagarla desde la app.
    const lista = (await pedir('GET', '/solicitudes', 'ana')).json() as Array<{ id: string }>;
    expect(lista.map((s) => s.id)).toContain(tarjeta.json().id);
    const auditoria = await pool.query(
      `SELECT actor, valor_nuevo FROM auditoria WHERE accion = 'alta_por_telefono' AND entidad_id = $1`,
      [tarjeta.json().id],
    );
    expect(auditoria.rows[0]).toMatchObject({ actor: id.coord, valor_nuevo: { clienteId: id.ana } });

    const efectivo = await pedir('POST', '/panel/solicitudes', 'coord', {
      clienteId: id.ana,
      motivo: 'llamó el hijo',
      solicitud: solicitud({ formaPago: 'efectivo', inicio: dia(4, 9) }),
    });
    expect(efectivo.statusCode, efectivo.body).toBe(201);
    expect(['buscando', 'ofertada', 'sin_cobertura']).toContain(
      (await pool.query('SELECT estado FROM solicitud WHERE id = $1', [efectivo.json().id])).rows[0].estado,
    );

    // Paciente de otro cliente o cliente inexistente: no se crea nada.
    const ajeno = await pedir('POST', '/panel/solicitudes', 'coord', {
      clienteId: id.enfermera,
      motivo: 'prueba',
      solicitud: solicitud(),
    });
    expect(ajeno.statusCode).toBe(404);
  });

  it('el monitor separa sin asignar, sin confirmar, check-in tardío y llamadas pendientes', async () => {
    const crear = async (inicio: string, formaPago = 'tarjeta') => {
      const r = await pedir('POST', '/solicitudes', 'ana', solicitud({ inicio, formaPago }));
      expect(r.statusCode, r.body).toBe(201);
      return r.json().id as string;
    };
    // Sin asignar: buscando.
    const buscando = await crear(dia(5, 9));
    await pool.query(`UPDATE solicitud SET estado = 'buscando' WHERE id = $1`, [buscando]);
    // Sin confirmar: asignada que empieza en unas horas.
    const pronto = await crear(dia(6, 9));
    await pool.query(`UPDATE solicitud SET estado = 'asignada' WHERE id = $1`, [pronto]);
    await pool.query(
      `UPDATE turno SET estado = 'asignado', prestador_id = $2, inicio = now() + interval '3 hours', fin = now() + interval '11 hours'
        WHERE solicitud_id = $1`,
      [pronto, id.enfermera],
    );
    // Check-in tardío: confirmada, empezó hace 40 min y nadie hizo check-in.
    const tarde = await crear(dia(7, 9));
    await pool.query(`UPDATE solicitud SET estado = 'confirmada' WHERE id = $1`, [tarde]);
    await pool.query(
      `UPDATE turno SET estado = 'confirmado', prestador_id = $2, inicio = now() - interval '40 minutes', fin = now() + interval '7 hours'
        WHERE solicitud_id = $1`,
      [tarde, id.enfermera],
    );
    // A tiempo: empezó hace 5 min (dentro de los 15 de margen) → no es tardío.
    const margen = await crear(dia(8, 9));
    await pool.query(`UPDATE solicitud SET estado = 'confirmada' WHERE id = $1`, [margen]);
    await pool.query(
      `UPDATE turno SET estado = 'confirmado', prestador_id = $2, inicio = now() - interval '5 minutes', fin = now() + interval '8 hours'
        WHERE solicitud_id = $1`,
      [margen, id.enfermera],
    );
    // Llamada pendiente: cliente nuevo en efectivo.
    const llamada = await crear(dia(9, 9), 'efectivo');
    expect((await pedir('POST', `/solicitudes/${llamada}/confirmar`, 'ana')).json().requiereLlamada).toBe(true);

    // Escalado a la coordinación (F1-47): el motor no encontró a nadie y el turno sigue sin prestador.
    const escalado = await crear(dia(4, 9));
    await pool.query(`UPDATE solicitud SET estado = 'buscando' WHERE id = $1`, [escalado]);
    await pool.query(
      `UPDATE turno SET escalado_en = now(), motivo_escalado = 'nadie aceptó la oferta' WHERE solicitud_id = $1`,
      [escalado],
    );
    // Incidencia abierta (F1-47): una normal y otra crítica en el turno tardío; la crítica sale primero.
    const turnoTarde = (await pool.query(`SELECT id FROM turno WHERE solicitud_id = $1`, [tarde])).rows[0].id;
    for (const [tipo, gravedad, horas] of [
      ['retraso', 'normal', 1],
      ['seguridad', 'critica', 2],
    ] as const)
      await pool.query(
        `INSERT INTO incidencia (id, turno_id, solicitud_id, tipo, gravedad, reportada_por, reportante_rol, responder_antes)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'cliente', now() + make_interval(hours => $6))`,
        [turnoTarde, tarde, tipo, gravedad, id.ana, horas],
      );

    const m = (await pedir('GET', '/panel/monitor', 'coord')).json();
    const ids = (lista: Array<{ solicitudId: string }>) => lista.map((x) => x.solicitudId);
    // El motor también escala solo las que no puede cubrir; todas siguen sin prestador.
    expect(ids(m.escalados)).toContain(escalado);
    const fe = m.escalados.find((x: { solicitudId: string }) => x.solicitudId === escalado);
    expect(fe).toMatchObject({ motivoEscalado: 'nadie aceptó la oferta' });
    expect(fe.turnoId).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids(m.escalados)).not.toContain(tarde);
    expect(ids(m.sinAsignar)).toContain(buscando);
    expect(ids(m.sinConfirmar)).toEqual([pronto]);
    expect(ids(m.checkinTardio)).toEqual([tarde]);
    expect(m.checkinTardio[0].minutosTarde).toBeGreaterThanOrEqual(39);
    expect(ids(m.llamadasPendientes)).toContain(llamada);
    expect(m.sinAsignar[0]).toMatchObject({ paciente: 'Caridad Pérez', telefonoCliente: '+5351234567' });
    expect(m.incidenciasAbiertas.disponible).toBe(true);
    expect(m.incidenciasAbiertas.elementos.map((i: { tipo: string }) => i.tipo)).toEqual(['seguridad', 'retraso']);
    expect(m.incidenciasAbiertas.elementos[0]).toMatchObject({
      gravedad: 'critica',
      estado: 'abierta',
      turnoId: turnoTarde,
      solicitudId: tarde,
      reportanteRol: 'cliente',
      vencida: false,
      descripcion: null,
    });
    expect(m.alertas).toEqual([]);

    const cola = (await pedir('GET', '/panel/cola', 'coord')).json() as Array<{ id: string; estado: string }>;
    expect(cola.map((s) => s.id)).toEqual(expect.arrayContaining([buscando, pronto, tarde, llamada]));
    expect(cola.every((s) => s.estado !== 'borrador')).toBe(true);
    const soloBuscando = (await pedir('GET', '/panel/cola?estado=buscando', 'coord')).json() as Array<{
      estado: string;
    }>;
    expect(soloBuscando.length).toBeGreaterThan(0);
    expect(soloBuscando.every((s) => s.estado === 'buscando')).toBe(true);
    expect((await pedir('GET', '/panel/cola?estado=inventado', 'coord')).statusCode).toBe(400);
  });
});
