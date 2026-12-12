import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearAplicacion } from '../src/aplicacion';
import { leerEntorno } from '../src/config/entorno';
import { localHabana } from '@e24/config';
import { ConciliacionServicio } from '../src/conciliacion/conciliacion.servicio';
import { ConfiguracionServicio } from '../src/configuracion/configuracion.servicio';
import { Cifrador, contextoCampo } from '../src/cripto/cifrado';
import { migrar } from '../src/db/migrar';
import { SesionesServicio } from '../src/identidad/sesiones.servicio';
import { type EstadoSolicitud, puedeTransitar } from '../src/solicitudes/maquina';
import { generarPlanDemostracion, MUNICIPIOS_DEMO, PREFIJO_TELEFONO_SEMILLAS } from '../src/semillas/datos';
import {
  BITACORA_DEMO,
  CHAT_DEMO,
  haySemillas,
  sembrarDemostracion,
  transicionesDemo,
} from '../src/semillas/semillas.servicio';
import { type TipoBitacora, validarDatos } from '../src/bitacora/bitacora.servicio';
import { detectarContacto } from '../src/chat/filtro';
import { mesHabana } from '../src/liquidaciones/ganancias';
import { semanaHabana } from '../src/liquidaciones/liquidaciones.servicio';

const url = process.env.DATABASE_URL_PRUEBAS;
const AHORA = Date.UTC(2026, 11, 12, 15, 0);

describe('semillas: plan sintético', () => {
  const plan = generarPlanDemostracion({ ahora: AHORA });

  it('es reproducible y cambia con la semilla', () => {
    expect(generarPlanDemostracion({ ahora: AHORA })).toEqual(plan);
    expect(generarPlanDemostracion({ ahora: AHORA, semilla: 7 }).clientes[0]).not.toEqual(plan.clientes[0]);
  });

  it('solo datos sintéticos: teléfonos del tramo reservado y únicos, emails .invalid, La Habana', () => {
    const telefonos = [
      ...plan.prestadores.map((p) => p.telefono),
      ...plan.clientes.flatMap((c) => [c.telefono, ...c.pacientes.map((p) => p.contactoEmergencia.telefono)]),
    ];
    expect(telefonos.every((t) => t.startsWith(PREFIJO_TELEFONO_SEMILLAS) && /^\+[1-9][0-9]{6,14}$/.test(t))).toBe(
      true,
    );
    expect(new Set(telefonos).size).toBe(telefonos.length);
    expect(plan.personal.every((p) => p.email.endsWith('.invalid'))).toBe(true);
    const municipios = MUNICIPIOS_DEMO.map((m) => m.municipio);
    expect(
      plan.clientes.every((c) => c.direccion.provincia === 'La Habana' && municipios.includes(c.direccion.municipio)),
    ).toBe(true);
    expect(plan.prestadores.every((p) => p.municipios.every((m) => municipios.includes(m)))).toBe(true);
  });

  it('historial completo: pasado, en curso y futuro; cada paso lo permite la máquina de estados', () => {
    expect(plan.prestadores).toHaveLength(12);
    expect(plan.clientes).toHaveLength(20);
    const resultados = new Set(plan.solicitudes.map((s) => s.resultado));
    for (const r of ['completada', 'calificada', 'cancelada_cliente', 'asignada']) expect(resultados).toContain(r);
    expect(plan.solicitudes.some((s) => s.inicio > AHORA)).toBe(true);
    for (const s of plan.solicitudes) {
      expect(s.creadaEn).toBeLessThan(AHORA);
      expect(s.precioCentavos).toBeGreaterThan(0);
      const pasos = transicionesDemo(s);
      for (const p of pasos.slice(1))
        expect(
          puedeTransitar(p.de as EstadoSolicitud, p.a as EstadoSolicitud, p.actor as never),
          `${p.de}→${p.a}`,
        ).toBe(true);
      for (let i = 1; i < pasos.length; i++) expect(pasos[i]!.en).toBeGreaterThan(pasos[i - 1]!.en);
      if (s.nota !== null) expect(s.resultado).toBe('calificada');
      if (s.resultado === 'buscando') expect(s.prestador).toBeNull();
    }
  });

  it('bitácora con las plantillas de la aplicación y chat sin datos de contacto', () => {
    for (const e of BITACORA_DEMO.flat()) expect(validarDatos(e.tipo as TipoBitacora, e.datos), e.tipo).not.toBeNull();
    expect(BITACORA_DEMO.flat().some((e) => e.tipo === 'medicacion')).toBe(false);
    for (const m of CHAT_DEMO) for (const t of [m.es, m.en]) expect(detectarContacto(t).tipos, t).toEqual([]);
  });
});

describe.skipIf(!url)('semillas: carga en Postgres', () => {
  let pool: Pool;
  const cifrador = new Cifrador('ab'.repeat(32));

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrar(pool, join(__dirname, '..', 'migraciones'));
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('nunca en producción', async () => {
    await expect(sembrarDemostracion(pool, cifrador, { entorno: 'produccion' })).rejects.toThrow(/producción/);
    expect(await haySemillas(pool)).toBe(false);
  });

  it('deja un entorno de demostración completo, cifrado, y no se repite', async () => {
    const plan = generarPlanDemostracion({ ahora: AHORA });
    const r = await sembrarDemostracion(pool, cifrador, { entorno: 'piloto', plan, ahora: AHORA });
    expect(r).toMatchObject({
      yaSembrado: false,
      personal: 3,
      prestadores: 12,
      clientes: 20,
      solicitudes: plan.solicitudes.length,
    });
    expect(r.calificaciones).toBeGreaterThan(0);

    const cuenta = async (sql: string) => Number((await pool.query<{ n: string }>(sql)).rows[0]!.n);
    expect(await cuenta(`SELECT count(*) n FROM prestador WHERE estado = 'aprobado'`)).toBe(12);
    expect(await cuenta('SELECT count(*) n FROM disponibilidad_regla')).toBeGreaterThan(12);
    expect(await cuenta(`SELECT count(*) n FROM turno WHERE estado = 'completado'`)).toBeGreaterThan(10);
    expect(await cuenta('SELECT count(*) n FROM transicion_solicitud')).toBeGreaterThan(plan.solicitudes.length * 3);
    expect(await cuenta('SELECT count(*) n FROM prestador WHERE servicios_completados > 0')).toBeGreaterThan(0);
    expect(await cuenta(`SELECT count(*) n FROM usuario WHERE telefono NOT LIKE '${PREFIJO_TELEFONO_SEMILLAS}%'`)).toBe(
      0,
    );

    // Los campos sensibles se descifran con la clave de la API y no van en claro.
    const p = (await pool.query('SELECT id, salud_cifrada, contacto_cifrado FROM paciente LIMIT 1')).rows[0];
    expect(
      cifrador.descifrarJson<{ movilidad: string }>(p.salud_cifrada, contextoCampo('paciente', p.id, 'salud'))
        .movilidad,
    ).toBeTruthy();
    expect(p.salud_cifrada).not.toMatch(/movilidad/);
    const s = (await pool.query('SELECT id, municipio, lugar_cifrado FROM solicitud LIMIT 1')).rows[0];
    const lugar = cifrador.descifrarJson<{ direccion: { municipio: string } }>(
      s.lugar_cifrado,
      contextoCampo('solicitud', s.id, 'lugar'),
    );
    expect(lugar.direccion.municipio).toBe(s.municipio);

    // El estado guardado de cada solicitud es el último paso de su recorrido.
    expect(
      await cuenta(`SELECT count(*) n FROM solicitud s WHERE s.estado <> (
         SELECT t.a FROM transicion_solicitud t WHERE t.solicitud_id = s.id ORDER BY t.creado_en DESC, t.id DESC LIMIT 1)`),
    ).toBe(0);

    // Dinero (D-89): cobros con la pasarela simulada, devoluciones de las cancelaciones, ganancias con
    // tarjeta y deudas de efectivo, todo en el libro, que cuadra asiento por asiento y en total.
    const tarjeta = plan.solicitudes.filter((x) => x.formaPago === 'tarjeta');
    const terminadas = (x: (typeof plan.solicitudes)[number]) =>
      x.resultado === 'completada' || x.resultado === 'calificada';
    expect(r.pagos).toBe(tarjeta.length);
    expect(r.pagos).toBeGreaterThan(0);
    expect(r.reembolsos).toBe(tarjeta.filter((x) => x.resultado === 'cancelada_cliente').length);
    const efectivoHecho = plan.solicitudes.filter((x) => x.formaPago === 'efectivo' && terminadas(x));
    expect(r.cobrosEfectivo).toBe(efectivoHecho.length);
    expect(r.cobrosEfectivo).toBeGreaterThan(0);
    expect(await cuenta('SELECT count(*) n FROM asiento')).toBe(r.asientos);
    expect(
      await cuenta(`SELECT count(*) n FROM (SELECT asiento_id FROM movimiento_contable GROUP BY asiento_id
                      HAVING sum(importe_centavos) <> 0 OR count(*) < 2) x`),
    ).toBe(0);
    expect(await cuenta('SELECT coalesce(sum(importe_centavos), 0) n FROM movimiento_contable')).toBe(0);
    // Cada turno completado tiene su asiento: ganancia con tarjeta, deuda en efectivo.
    expect(
      await cuenta(`SELECT count(*) n FROM turno t JOIN solicitud s ON s.id = t.solicitud_id
                     WHERE t.estado = 'completado' AND NOT EXISTS (SELECT 1 FROM asiento a WHERE a.clave_idempotencia =
                       (CASE s.forma_pago WHEN 'tarjeta' THEN 'ganancia:' ELSE 'deuda_efectivo:' END) || t.id)`),
    ).toBe(0);
    // Los anticipos guardan solo lo cobrado de los servicios que aún no se han prestado.
    const pendientes = tarjeta
      .filter((x) => ['en_curso', 'asignada', 'buscando'].includes(x.resultado))
      .reduce((t, x) => t + x.precioCentavos, 0);
    expect(
      await cuenta(
        `SELECT coalesce(sum(importe_centavos), 0) n FROM movimiento_contable WHERE cuenta_id = 'anticipos_clientes'`,
      ),
    ).toBe(-pendientes);
    // Check-in y salida de los turnos hechos; el asiento lleva la fecha del servicio, no la de la carga.
    expect(
      await cuenta(`SELECT count(*) n FROM turno WHERE estado = 'completado'
                     AND (checkin_en IS NULL OR checkout_en IS NULL OR minutos_reales IS NULL OR checkout_conforme IS NOT TRUE)`),
    ).toBe(0);
    expect(await cuenta(`SELECT count(*) n FROM turno WHERE estado = 'en_curso' AND checkin_en IS NULL`)).toBe(0);
    expect(await cuenta(`SELECT count(*) n FROM asiento WHERE creado_en < now() - interval '30 days'`)).toBeGreaterThan(
      0,
    );

    // Parte 3 (D-90): bitácora cifrada y válida dentro de cada turno de su autor, chat cifrado,
    // familiares observadores activos y dos liquidaciones de la semana pasada.
    expect(r.bitacora).toBeGreaterThan(0);
    const entradas = (await pool.query('SELECT id, tipo, datos_cifrados FROM bitacora_entrada')).rows;
    expect(entradas).toHaveLength(r.bitacora);
    for (const e of entradas) {
      expect(e.datos_cifrados).not.toMatch(/tension|comida|texto/);
      const datos = cifrador.descifrarJson(e.datos_cifrados, contextoCampo('bitacora', e.id, 'datos'));
      expect(validarDatos(e.tipo, datos), e.tipo).not.toBeNull();
    }
    expect(
      await cuenta(`SELECT count(*) n FROM bitacora_entrada b JOIN turno t ON t.id = b.turno_id
                     WHERE b.autor_id <> t.prestador_id OR t.estado NOT IN ('completado', 'en_curso')
                        OR b.creado_en < t.inicio OR b.creado_en > t.fin OR b.creado_en > to_timestamp(${AHORA / 1000})`),
    ).toBe(0);
    expect(r.mensajesChat).toBeGreaterThan(0);
    const mensajes = (await pool.query('SELECT id, texto_cifrado, oculto FROM chat_mensaje')).rows;
    expect(mensajes).toHaveLength(r.mensajesChat);
    for (const m of mensajes) {
      expect(m.oculto).toBe(false);
      const texto = cifrador.descifrar(m.texto_cifrado, contextoCampo('chat', m.id, 'texto'));
      expect(CHAT_DEMO.some((x) => x.es === texto || x.en === texto)).toBe(true);
    }
    expect(r.observadores).toBe(2);
    expect(
      await cuenta(`SELECT count(*) n FROM familiar_observador f JOIN usuario u ON u.id = f.usuario_id
                     WHERE f.estado = 'activo' AND 'observador' = ANY (u.roles)
                       AND EXISTS (SELECT 1 FROM bitacora_entrada b WHERE b.paciente_id = f.paciente_id)`),
    ).toBe(2);
    expect(r.liquidaciones).toBe(2);
    const liq = (
      await pool.query<{ referencia: string; clave_idempotencia: string; creado_en: Date }>(
        `SELECT referencia, clave_idempotencia, creado_en FROM asiento WHERE tipo = 'liquidacion'`,
      )
    ).rows;
    expect(liq).toHaveLength(2);
    for (const l of liq) {
      expect(AHORA - l.creado_en.getTime()).toBeGreaterThan(5 * 86_400_000);
      expect(semanaHabana(l.creado_en.getTime())).not.toBe(semanaHabana(AHORA));
      expect(l.clave_idempotencia).toBe(`liquidacion:${semanaHabana(l.creado_en.getTime())}:${l.referencia}`);
    }
    expect(await cuenta(`SELECT count(*) n FROM auditoria WHERE accion = 'liquidar'`)).toBe(2);

    const otra = await sembrarDemostracion(pool, cifrador, { entorno: 'piloto' });
    expect(otra.yaSembrado).toBe(true);
    expect(await cuenta('SELECT count(*) n FROM prestador')).toBe(12);
  });

  it('el panel de coordinación las muestra con la clave de la API', async () => {
    const entorno = leerEntorno({
      NODE_ENV: 'test',
      DATABASE_URL: url!,
      E24_SECRETO_JWT: 's'.repeat(48),
      E24_CLAVE_DATOS: 'ab'.repeat(32),
    });
    const app: NestFastifyApplication = await crearAplicacion(entorno, pool);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    try {
      await app.get(ConfiguracionServicio).sembrar();
      const coord = (await pool.query<{ id: string }>(`SELECT id FROM usuario WHERE roles = '{coordinador}'`)).rows[0]!
        .id;
      const token = (await app.get(SesionesServicio).abrir(coord, ['coordinador'], { mfa: true })).acceso;
      const pedir = (ruta: string) =>
        app.inject({ method: 'GET', url: `/api/v1${ruta}`, headers: { authorization: `Bearer ${token}` } });
      const desde = new Date(AHORA - 60 * 86_400_000).toISOString();
      const hasta = new Date(AHORA).toISOString();
      for (const ruta of ['/panel/monitor', '/panel/cola', `/panel/indicadores?desde=${desde}&hasta=${hasta}`]) {
        const r = await pedir(ruta);
        expect(r.statusCode, ruta).toBe(200);
      }
      // Ingresos con tarjeta y en efectivo en los indicadores.
      const ind = (await pedir(`/panel/indicadores?desde=${desde}&hasta=${hasta}`)).json() as {
        indicadores: Array<{ clave: string; numerador?: number; denominador?: number }>;
      };
      const pagoTarjeta = ind.indicadores.find((i) => i.clave === 'pagoTarjeta')!;
      expect(pagoTarjeta.numerador).toBeGreaterThan(0);
      expect(pagoTarjeta.denominador).toBeGreaterThan(pagoTarjeta.numerador!);
      // La conciliación de los días con cobros cuadra con la pasarela simulada.
      const dias = await pool.query<{ cobrado_en: Date }>(
        `SELECT cobrado_en FROM pago WHERE proveedor = 'simulado' ORDER BY cobrado_en DESC LIMIT 3`,
      );
      expect(dias.rows.length).toBeGreaterThan(0);
      for (const d of dias.rows) {
        const res = await app.get(ConciliacionServicio).conciliar(localHabana(d.cobrado_en.getTime()).fecha);
        expect(res.revisados).toBeGreaterThan(0);
        expect(res).toMatchObject({ estado: 'cuadra', diferencias: 0 });
      }
      const ret = await pedir(`/panel/retencion?desde=${desde}&hasta=${hasta}`);
      expect(ret.statusCode).toBe(200);
      const embudo = ret.json().embudo as { pasos: Array<{ paso: string; cuenta: number }> };
      expect(embudo.pasos.find((p) => p.paso === 'creada')!.cuenta).toBeGreaterThan(0);
      expect(embudo.pasos.find((p) => p.paso === 'completada')!.cuenta).toBeGreaterThan(0);

      // El familiar observador ve la bitácora de su paciente.
      const sesiones = app.get(SesionesServicio);
      const con = (token: string) => (ruta: string) =>
        app.inject({ method: 'GET', url: `/api/v1${ruta}`, headers: { authorization: `Bearer ${token}` } });
      const obs = (
        await pool.query<{ usuario_id: string; paciente_id: string }>(
          `SELECT usuario_id, paciente_id FROM familiar_observador WHERE estado = 'activo' LIMIT 1`,
        )
      ).rows[0]!;
      const bit = await con((await sesiones.abrir(obs.usuario_id, ['observador'], { mfa: false })).acceso)(
        `/pacientes/${obs.paciente_id}/bitacora`,
      );
      expect(bit.statusCode).toBe(200);
      expect((bit.json() as { entradas: unknown[] }).entradas.length).toBeGreaterThan(0);

      // Los prestadores liquidados ven su liquidación en el mes y, después, lo que se les vuelve a deber.
      const liquidadas = (
        await pool.query<{ referencia: string; creado_en: Date }>(
          `SELECT referencia, creado_en FROM asiento WHERE tipo = 'liquidacion'`,
        )
      ).rows;
      for (const liq of liquidadas) {
        const gan = await con((await sesiones.abrir(liq.referencia, ['prestador'], { mfa: false })).acceso)(
          `/prestadores/yo/ganancias?mes=${mesHabana(liq.creado_en.getTime())}`,
        );
        expect(gan.statusCode).toBe(200);
        const g = gan.json() as {
          saldo: { porPagar: number };
          liquidaciones: Array<{ pagado: number; compensado: number }>;
        };
        expect(g.liquidaciones).toHaveLength(1);
        expect(g.liquidaciones[0]!.pagado + g.liquidaciones[0]!.compensado).toBeGreaterThan(0);
        expect(g.saldo.porPagar).toBeGreaterThan(0);
      }
    } finally {
      await app.close();
    }
  });
});
