import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { diaSemanaIso, instanteHabana, localHabana, reglasPorDefecto, sumarDias } from '@e24/config';
import { comisionCentavos, tasaComision } from '@e24/precios';
import { ContabilidadServicio } from '../contabilidad/contabilidad.servicio';
import { type Cifrador, contextoCampo } from '../cripto/cifrado';
import { generarPlanDemostracion, type PlanDemo, PREFIJO_TELEFONO_SEMILLAS, type SolicitudDemo } from './datos';

const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

export interface ResumenSemillas {
  yaSembrado: boolean;
  personal: number;
  prestadores: number;
  clientes: number;
  pacientes: number;
  solicitudes: number;
  turnos: number;
  calificaciones: number;
  /** Cobros con tarjeta de la pasarela simulada (incluye los reembolsados). */
  pagos: number;
  reembolsos: number;
  cobrosEfectivo: number;
  asientos: number;
  /** Entradas de bitácora (cifradas) de los turnos recientes. */
  bitacora: number;
  mensajesChat: number;
  /** Familiares observadores activos. */
  observadores: number;
  liquidaciones: number;
  porEstado: Record<string, number>;
}

/** Resúmenes de salida que escribe el prestador en el check-out (sin datos de salud). */
const RESUMENES = [
  'Turno tranquilo. Comió bien y descansó.',
  'Paseo corto por la casa y aseo. Sin novedades.',
  'Tomó la merienda y vimos la novela. Todo en orden.',
  'Durmió casi todo el turno. Sin novedades.',
];

/**
 * Bitácora de demostración (parte 3, D-90): lo que anota el prestador con las plantillas de la
 * aplicación (`PLANTILLAS` de `bitacora.servicio`; la prueba las valida con `validarDatos`). Sin
 * medicación: solo la anota quien tiene la indicación de un médico. `parte`: momento del turno (0 a 1).
 */
export const BITACORA_DEMO: Array<Array<{ tipo: string; datos: Record<string, unknown>; parte: number }>> = [
  [
    {
      tipo: 'signos_vitales',
      datos: { tensionSistolica: 126, tensionDiastolica: 78, pulso: 74, temperatura: 36.6 },
      parte: 0.05,
    },
    { tipo: 'alimentacion', datos: { comida: 'almuerzo', cantidad: 'casi_todo', liquidosMl: 400 }, parte: 0.5 },
    { tipo: 'animo', datos: { estado: 'tranquilo', nota: 'Conversó con la vecina un rato.' }, parte: 0.9 },
  ],
  [
    { tipo: 'higiene', datos: { tipo: 'aseo_parcial' }, parte: 0.1 },
    { tipo: 'movilidad', datos: { actividad: 'Paseo corto por la sala con el andador', ayuda: 'parcial' }, parte: 0.4 },
    { tipo: 'sueno', datos: { horas: 2, calidad: 'buena', nota: 'Siesta después del almuerzo.' }, parte: 0.8 },
  ],
  [
    {
      tipo: 'signos_vitales',
      datos: { tensionSistolica: 134, tensionDiastolica: 82, pulso: 80, saturacion: 96 },
      parte: 0.05,
    },
    { tipo: 'alimentacion', datos: { comida: 'merienda', cantidad: 'todo', liquidosMl: 250 }, parte: 0.6 },
    { tipo: 'nota', datos: { texto: 'Sin novedades. Queda acostado y con el timbre a mano.' }, parte: 0.95 },
  ],
];

/**
 * Chat de demostración: coordinación de la visita, sin teléfonos, emails ni frases de contacto
 * (la prueba pasa cada texto por el filtro del chat). El prestador escribe en español.
 */
export const CHAT_DEMO: Array<{ autor: 'cliente' | 'prestador'; es: string; en: string; minutos: number }> = [
  {
    autor: 'cliente',
    es: 'Buenas, gracias por aceptar. La llave la tiene la vecina de al lado.',
    en: 'Hi, thanks for taking the shift. The neighbour next door has the key.',
    minutos: 10,
  },
  {
    autor: 'prestador',
    es: 'Buenas, con gusto. Llego unos minutos antes para conocer la casa.',
    en: 'Buenas, con gusto. Llego unos minutos antes para conocer la casa.',
    minutos: 25,
  },
  { autor: 'cliente', es: 'Perfecto, muchas gracias.', en: 'Perfect, thank you.', minutos: 40 },
];

/** Turnos recientes con bitácora (días) y con chat (días tras su fin). */
const DIAS_BITACORA = 21;
const DIAS_CHAT = 7;

/** Lunes (AAAA-MM-DD, La Habana) de la semana del instante, como `semanaHabana` de las liquidaciones. */
function lunesHabana(ms: number): string {
  const fecha = localHabana(ms).fecha;
  return sumarDias(fecha, 1 - diaSemanaIso(fecha));
}

/** Estado final de la solicitud y del turno según el resultado del plan. */
const FINAL: Record<SolicitudDemo['resultado'], { solicitud: string; turno: string }> = {
  completada: { solicitud: 'completada', turno: 'completado' },
  calificada: { solicitud: 'calificada', turno: 'completado' },
  cancelada_cliente: { solicitud: 'cancelada_cliente', turno: 'cancelado' },
  en_curso: { solicitud: 'en_curso', turno: 'en_curso' },
  asignada: { solicitud: 'confirmada', turno: 'confirmado' },
  buscando: { solicitud: 'buscando', turno: 'pendiente' },
};

/** Recorrido de estados de cada solicitud, con quién y cuándo (para `transicion_solicitud`). */
export function transicionesDemo(s: SolicitudDemo): Array<{ de: string | null; a: string; actor: string; en: number }> {
  const t: Array<{ de: string | null; a: string; actor: string; en: number }> = [
    { de: null, a: 'borrador', actor: 'cliente', en: s.creadaEn },
    { de: 'borrador', a: 'pendiente_pago', actor: 'cliente', en: s.creadaEn + 2 * MIN },
    { de: 'pendiente_pago', a: 'buscando', actor: 'sistema', en: s.creadaEn + 5 * MIN },
  ];
  if (s.resultado === 'buscando') return t;
  t.push(
    { de: 'buscando', a: 'ofertada', actor: 'sistema', en: s.creadaEn + 6 * MIN },
    { de: 'ofertada', a: 'asignada', actor: 'prestador', en: s.creadaEn + 40 * MIN },
    { de: 'asignada', a: 'confirmada', actor: 'prestador', en: s.creadaEn + 2 * HORA },
  );
  if (s.resultado === 'asignada') return t;
  if (s.resultado === 'cancelada_cliente') {
    t.push({
      de: 'confirmada',
      a: 'cancelada_cliente',
      actor: 'cliente',
      en: Math.max(s.creadaEn + 3 * HORA, s.inicio - DIA),
    });
    return t;
  }
  t.push({ de: 'confirmada', a: 'en_curso', actor: 'prestador', en: s.inicio + 5 * MIN });
  if (s.resultado === 'en_curso') return t;
  const fin = s.inicio + s.horas * HORA;
  t.push({ de: 'en_curso', a: 'completada', actor: 'prestador', en: fin });
  if (s.resultado === 'calificada') t.push({ de: 'completada', a: 'calificada', actor: 'sistema', en: fin + 3 * HORA });
  return t;
}

/** ¿La base ya tiene las semillas? Se reconocen por el tramo de teléfonos reservado. */
export async function haySemillas(pool: Pool | PoolClient): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM usuario WHERE telefono LIKE $1 LIMIT 1', [
    `${PREFIJO_TELEFONO_SEMILLAS}%`,
  ]);
  return !!rowCount;
}

/**
 * Siembra el entorno de demostración en una sola transacción (F1-43, D-88). Si ya está sembrado no
 * hace nada. Nunca en producción. Los campos sensibles van cifrados con la clave de datos, igual que
 * los que crea la aplicación, para que el panel y las apps los muestren.
 */
export async function sembrarDemostracion(
  pool: Pool,
  cifrador: Cifrador,
  opciones: { entorno: string; plan?: PlanDemo; ahora?: number },
): Promise<ResumenSemillas> {
  if (opciones.entorno === 'produccion') throw new Error('Las semillas de demostración no se cargan en producción');
  const ahora = opciones.ahora ?? Date.now();
  const plan = opciones.plan ?? generarPlanDemostracion({ ahora });
  const resumen: ResumenSemillas = {
    yaSembrado: false,
    personal: 0,
    prestadores: 0,
    clientes: 0,
    pacientes: 0,
    solicitudes: 0,
    turnos: 0,
    calificaciones: 0,
    pagos: 0,
    reembolsos: 0,
    cobrosEfectivo: 0,
    asientos: 0,
    bitacora: 0,
    mensajesChat: 0,
    observadores: 0,
    liquidaciones: 0,
    porEstado: {},
  };
  const libro = new ContabilidadServicio(pool);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT pg_advisory_xact_lock(hashtext('e24:semillas'))");
    if (await haySemillas(c)) {
      await c.query('ROLLBACK');
      return { ...resumen, yaSembrado: true };
    }
    const id: Record<string, string> = {};
    const pacienteId: Record<string, string> = {};

    for (const p of plan.personal) {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO usuario (roles, email, telefono) VALUES ($1, $2, $3) RETURNING id`,
        [[p.rol], p.email, `${PREFIJO_TELEFONO_SEMILLAS}9${String(resumen.personal).padStart(3, '0')}`],
      );
      id[p.clave] = rows[0]!.id;
      resumen.personal++;
    }

    for (const p of plan.prestadores) {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO usuario (roles, telefono, creado_en) VALUES ('{prestador}', $1, $2) RETURNING id`,
        [p.telefono, new Date(ahora - (p.aprobadoHaceDias + 20) * DIA)],
      );
      id[p.clave] = rows[0]!.id;
      await c.query(
        `INSERT INTO prestador (usuario_id, nombre, sexo, tipo, municipios, servicios, lat, lon, distancia_maxima_km, estado,
           en_periodo_prueba, entrevista_ok, prueba_ok, antecedentes_verificados, antecedentes_fecha,
           codigo_conducta_aceptado_en, creado_en, aprobado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 8, 'aprobado', false, true, true, true, $9, $10, $10, $11)`,
        [
          id[p.clave],
          p.nombre,
          p.sexo,
          p.tipo,
          p.municipios,
          p.servicios,
          p.lat,
          p.lon,
          new Date(ahora - (p.aprobadoHaceDias + 10) * DIA).toISOString().slice(0, 10),
          new Date(ahora - (p.aprobadoHaceDias + 20) * DIA),
          new Date(ahora - p.aprobadoHaceDias * DIA),
        ],
      );
      for (const d of p.disponibilidad)
        await c.query(`INSERT INTO disponibilidad_regla (prestador_id, dia, desde, hasta) VALUES ($1, $2, $3, $4)`, [
          id[p.clave],
          d.dia,
          d.desde,
          d.hasta,
        ]);
      resumen.prestadores++;
    }

    const direccion: Record<string, PlanDemo['clientes'][number]['direccion']> = {};
    for (const cl of plan.clientes) {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO usuario (roles, telefono, idioma, pais, creado_en) VALUES ('{cliente}', $1, $2, $3, $4) RETURNING id`,
        [cl.telefono, cl.idioma, cl.pais, new Date(ahora - 150 * DIA)],
      );
      id[cl.clave] = rows[0]!.id;
      direccion[cl.clave] = cl.direccion;
      await c.query('INSERT INTO cliente (usuario_id, creado_en) VALUES ($1, $2)', [
        id[cl.clave],
        new Date(ahora - 150 * DIA),
      ]);
      resumen.clientes++;
      for (const pa of cl.pacientes) {
        const pid = randomUUID();
        pacienteId[pa.clave] = pid;
        await c.query(
          `INSERT INTO paciente (id, cliente_id, nombre, anio_nacimiento, sexo, salud_cifrada, contacto_cifrado, consentimiento, creado_en)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            pid,
            id[cl.clave],
            pa.nombre,
            pa.anioNacimiento,
            pa.sexo,
            cifrador.cifrarJson(pa.salud, contextoCampo('paciente', pid, 'salud')),
            cifrador.cifrarJson(pa.contactoEmergencia, contextoCampo('paciente', pid, 'contacto')),
            { otorgadoPor: pa.contactoEmergencia.nombre, parentesco: pa.contactoEmergencia.parentesco },
            new Date(ahora - 150 * DIA),
          ],
        );
        resumen.pacientes++;
      }
    }

    // Liquidación de demostración (D-90): el lunes de la semana pasada a las 10:00, a dos prestadores con
    // algo disponible, con lo sembrado hasta entonces (el plan va ordenado por inicio). Primero los que
    // después vuelven a ganar con tarjeta, para que su pantalla de ganancias muestre las dos cosas.
    const instanteLiquidacion = instanteHabana(sumarDias(lunesHabana(ahora), -7), 10);
    const ganaDespues = new Set(
      plan.solicitudes
        .filter(
          (x) =>
            x.inicio >= instanteLiquidacion &&
            x.formaPago === 'tarjeta' &&
            (x.resultado === 'completada' || x.resultado === 'calificada'),
        )
        .map((x) => x.prestador),
    );
    const ordenLiquidacion = [
      ...plan.prestadores.filter((p) => ganaDespues.has(p.clave)),
      ...plan.prestadores.filter((p) => !ganaDespues.has(p.clave)),
    ];
    let liquidado = false;
    const liquidar = async () => {
      liquidado = true;
      const semana = lunesHabana(instanteLiquidacion);
      for (const p of ordenLiquidacion) {
        if (resumen.liquidaciones >= 2) break;
        const prestadorId = id[p.clave]!;
        const saldo = await libro.saldoPrestador(prestadorId, instanteLiquidacion, c);
        if (saldo.disponible <= 0) continue;
        const r = await libro.liquidar(
          {
            prestadorId,
            clave: `${semana}:${prestadorId}`,
            creadoPor: id.finanzas,
            ahora: instanteLiquidacion,
            creadoEn: new Date(instanteLiquidacion),
          },
          c,
        );
        if (r.repetida || r.pagado + r.compensado === 0) continue;
        const { rows } = await c.query<{ id: string }>('SELECT id FROM asiento WHERE clave_idempotencia = $1', [
          `liquidacion:${semana}:${prestadorId}`,
        ]);
        // Como `LiquidacionesServicio.ejecutar`: queda en la auditoría a nombre de finanzas.
        await c.query(
          `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id, valor_nuevo, creado_en)
           VALUES ($1, 'finanzas', 'liquidar', 'liquidacion', $2, $3::jsonb, $4)`,
          [id.finanzas, rows[0]!.id, JSON.stringify({ prestadorId, semana, ...r }), new Date(instanteLiquidacion)],
        );
        resumen.liquidaciones++;
        resumen.asientos++;
      }
    };
    const clientePlan = Object.fromEntries(plan.clientes.map((cl) => [cl.clave, cl]));
    const conBitacora: string[] = [];

    const completados: Record<string, number> = {};
    const previosPar: Record<string, number> = {};
    const notas: Record<string, number[]> = {};
    for (const s of plan.solicitudes) {
      if (!liquidado && s.inicio >= instanteLiquidacion) await liquidar();
      const sid = randomUUID();
      const final = FINAL[s.resultado];
      const pasos = transicionesDemo(s);
      const lugar = { tipo: 'domicilio', direccion: direccion[s.cliente]! };
      await c.query(
        `INSERT INTO solicitud (id, cliente_id, paciente_id, servicio, modalidad, municipio, lugar_cifrado, preferencia_sexo,
           urgente, forma_pago, precio_centavos, precio_detalle, estado, creado_en, actualizado_en)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'indiferente', $8, $9, $10, $11, $12, $13, $14)`,
        [
          sid,
          id[s.cliente],
          pacienteId[s.paciente],
          s.servicio,
          s.modalidad,
          lugar.direccion.municipio,
          cifrador.cifrarJson(lugar, contextoCampo('solicitud', sid, 'lugar')),
          s.urgente,
          s.formaPago,
          s.precioCentavos,
          { sintetico: true, horas: s.horas, totalCentavos: s.precioCentavos },
          final.solicitud,
          new Date(s.creadaEn),
          new Date(pasos.at(-1)!.en),
        ],
      );
      for (const p of pasos)
        await c.query(
          `INSERT INTO transicion_solicitud (solicitud_id, de, a, actor_tipo, actor_id, creado_en) VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            sid,
            p.de,
            p.a,
            p.actor,
            p.actor === 'cliente' ? id[s.cliente] : p.actor === 'prestador' && s.prestador ? id[s.prestador] : null,
            new Date(p.en),
          ],
        );
      const fin = s.inicio + s.horas * HORA;
      const empezado = final.turno === 'completado' || final.turno === 'en_curso';
      const terminado = final.turno === 'completado';
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado, creado_en, checkin_en, checkout_en, minutos_reales,
           resumen, cobrado_efectivo, checkout_confirmado_en, checkout_conforme)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          sid,
          new Date(s.inicio),
          new Date(fin),
          s.prestador ? id[s.prestador] : null,
          final.turno,
          new Date(s.creadaEn),
          empezado ? new Date(s.inicio + 5 * MIN) : null,
          terminado ? new Date(fin) : null,
          terminado ? s.horas * 60 - 5 : null,
          terminado ? RESUMENES[resumen.solicitudes % RESUMENES.length] : null,
          terminado && s.formaPago === 'efectivo',
          terminado ? new Date(fin + 2 * HORA) : null,
          terminado ? true : null,
        ],
      );
      const turnoId = rows[0]!.id;
      const prestadorId = s.prestador ? id[s.prestador]! : null;
      // Comisión como `EfectivoServicio.comisionDeTurno`: cuenta los turnos que el prestador ya completó con
      // ese cliente (el plan va ordenado por inicio). Con las reglas por defecto de la configuración.
      const par = `${s.cliente}|${s.prestador}`;
      const { tasa, motivo } = tasaComision(reglasPorDefecto.comision, {
        esPlan: false,
        serviciosPreviosMismoCliente: previosPar[par] ?? 0,
      });
      const comision = comisionCentavos(s.precioCentavos, tasa);
      if (terminado) previosPar[par] = (previosPar[par] ?? 0) + 1;

      if (s.formaPago === 'tarjeta') {
        // Cobro con la pasarela simulada al pasar a buscar persona, con su asiento (la conciliación cuadra).
        const pagoId = randomUUID();
        const idExterno = `sim_demo_${resumen.pagos + 1}`;
        const cobradoEn = new Date(s.creadaEn + 5 * MIN);
        const reembolsado = final.solicitud === 'cancelada_cliente';
        await c.query(
          `INSERT INTO pasarela_simulada (id_externo, clave_idempotencia, referencia, importe_centavos, estado, url_retorno, creado_en)
           VALUES ($1, $2, $3, $4, 'pagado', 'https://enfermera24.invalid/pago', $5)`,
          [idExterno, `demo:${sid}`, pagoId, s.precioCentavos, new Date(s.creadaEn + 2 * MIN)],
        );
        await c.query(
          `INSERT INTO pago (id, solicitud_id, cliente_id, proveedor, id_externo, importe_centavos, estado, clave_idempotencia,
             cobrado_en, creado_en, actualizado_en)
           VALUES ($1, $2, $3, 'simulado', $4, $5, $6, $7, $8, $9, $10)`,
          [
            pagoId,
            sid,
            id[s.cliente],
            idExterno,
            s.precioCentavos,
            reembolsado ? 'reembolsado' : 'cobrado',
            `demo:${sid}`,
            cobradoEn,
            new Date(s.creadaEn + 2 * MIN),
            reembolsado ? new Date(pasos.at(-1)!.en) : cobradoEn,
          ],
        );
        await libro.cobro({ pagoId, importe: s.precioCentavos, creadoEn: cobradoEn }, c);
        resumen.pagos++;
        resumen.asientos++;
        if (reembolsado) {
          // Cancelación de la clienta: devolución total desde los anticipos.
          const en = new Date(pasos.at(-1)!.en);
          await c.query(
            `INSERT INTO reembolso (solicitud_id, pago_id, origen, importe_centavos, motivo, estado, solicitado_por, resuelto_en, creado_en)
             VALUES ($1, $2, 'cancelacion', $3, 'cancelación con 0 % de cargo', 'ejecutado', $4, $5, $5)`,
            [sid, pagoId, s.precioCentavos, id[s.cliente], en],
          );
          await libro.reembolso({ clave: `cancelacion:${sid}`, pagoId, importe: s.precioCentavos, creadoEn: en }, c);
          resumen.reembolsos++;
          resumen.asientos++;
        }
        if (terminado && prestadorId) {
          // Check-out con tarjeta: ganancia del prestador retenida 48 h y comisión (D-89).
          await libro.ganancia(
            { turnoId, prestadorId, bruto: s.precioCentavos, comision, ahora: fin, creadoEn: new Date(fin) },
            c,
          );
          resumen.asientos++;
        }
      } else if (terminado && prestadorId) {
        // Efectivo: el prestador marca el cobro en el check-out y la clienta lo confirma; queda debiendo la comisión.
        const confirmado = new Date(fin + 2 * HORA);
        await c.query(
          `INSERT INTO cobro_efectivo (turno_id, solicitud_id, prestador_id, importe_centavos, moneda, importe_moneda, estado,
             marcado_en, respondido_por, respondido_como, respondido_en, tasa_comision, motivo_comision, comision_centavos)
           VALUES ($1, $2, $3, $4, 'USD', $5, 'confirmado', $6, $7, 'cliente', $8, $9, $10, $11)`,
          [
            turnoId,
            sid,
            prestadorId,
            s.precioCentavos,
            (s.precioCentavos / 100).toFixed(2),
            new Date(fin),
            id[s.cliente],
            confirmado,
            tasa,
            motivo,
            comision,
          ],
        );
        await libro.deudaEfectivo({ turnoId, prestadorId, comision, creadoEn: confirmado }, c);
        resumen.cobrosEfectivo++;
        resumen.asientos++;
      }
      resumen.solicitudes++;
      resumen.turnos++;
      resumen.porEstado[final.solicitud] = (resumen.porEstado[final.solicitud] ?? 0) + 1;
      if (final.turno === 'completado' && s.prestador) completados[s.prestador] = (completados[s.prestador] ?? 0) + 1;
      if (s.nota !== null && s.prestador) {
        const cuando = new Date(fin + 3 * HORA);
        await c.query(
          `INSERT INTO calificacion (id, turno_id, solicitud_id, autor_id, autor_rol, destinatario_id, nota, publicar_desde,
             publicada_en, revision, creada_en)
           VALUES ($1, $2, $3, $4, 'cliente', $5, $6, $7, $8, $9, $7)`,
          [
            randomUUID(),
            turnoId,
            sid,
            id[s.cliente],
            id[s.prestador],
            s.nota,
            cuando,
            s.nota >= 3 ? cuando : null,
            s.nota < 3 ? 'pendiente' : null,
          ],
        );
        (notas[s.prestador] ??= []).push(s.nota);
        resumen.calificaciones++;
      }

      // Bitácora cifrada de los turnos recientes (completados y en curso), como la escribe el prestador.
      if (prestadorId && (final.turno === 'en_curso' || (terminado && fin >= ahora - DIAS_BITACORA * DIA))) {
        const entradas = BITACORA_DEMO[resumen.turnos % BITACORA_DEMO.length]!;
        let n = 0;
        for (const e of entradas) {
          const en = s.inicio + Math.round(e.parte * s.horas * HORA);
          if (en > ahora) continue;
          const bid = randomUUID();
          await c.query(
            `INSERT INTO bitacora_entrada (id, autor_id, id_local, turno_id, solicitud_id, paciente_id, tipo, datos_cifrados,
               creado_en, recibido_en)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
            [
              bid,
              prestadorId,
              `demo-${turnoId}-${n++}`,
              turnoId,
              sid,
              pacienteId[s.paciente],
              e.tipo,
              cifrador.cifrarJson(e.datos, contextoCampo('bitacora', bid, 'datos')),
              new Date(en),
            ],
          );
          resumen.bitacora++;
        }
        if (n && !conBitacora.includes(s.paciente)) conBitacora.push(s.paciente);
      }

      // Chat del turno tras confirmarse: en los próximos, en curso y en los terminados hace poco.
      const reciente = terminado
        ? fin >= ahora - DIAS_CHAT * DIA
        : final.turno === 'en_curso' || final.turno === 'confirmado';
      if (prestadorId && reciente) {
        const confirmada = pasos.find((p) => p.a === 'confirmada')!.en;
        const idioma = clientePlan[s.cliente]?.idioma === 'en' ? 'en' : 'es';
        for (const m of CHAT_DEMO) {
          const en = confirmada + m.minutos * MIN;
          if (en > ahora) continue;
          const mid = randomUUID();
          await c.query(
            `INSERT INTO chat_mensaje (id, turno_id, solicitud_id, autor_id, autor_rol, texto_cifrado, creado_en)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              mid,
              turnoId,
              sid,
              m.autor === 'cliente' ? id[s.cliente] : prestadorId,
              m.autor,
              cifrador.cifrar(m.autor === 'cliente' ? m[idioma] : m.es, contextoCampo('chat', mid, 'texto')),
              new Date(en),
            ],
          );
          resumen.mensajesChat++;
        }
      }
    }
    if (!liquidado) await liquidar();

    // Familiar observador activo en dos pacientes con bitácora: su contacto de emergencia, que aceptó la invitación.
    for (const clave of conBitacora.slice(0, 2)) {
      const cl = plan.clientes.find((x) => x.pacientes.some((pa) => pa.clave === clave))!;
      const pa = cl.pacientes.find((x) => x.clave === clave)!;
      const invitado = new Date(ahora - 60 * DIA);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO usuario (roles, telefono, idioma, creado_en) VALUES ('{observador}', $1, $2, $3) RETURNING id`,
        [pa.contactoEmergencia.telefono, cl.idioma, invitado],
      );
      await c.query(
        `INSERT INTO familiar_observador (paciente_id, destino, usuario_id, estado, invitado_por, creado_en, aceptado_en)
         VALUES ($1, $2, $3, 'activo', $4, $5, $6)`,
        [
          pacienteId[clave],
          pa.contactoEmergencia.telefono,
          rows[0]!.id,
          id[cl.clave],
          invitado,
          new Date(invitado.getTime() + HORA),
        ],
      );
      resumen.observadores++;
    }
    for (const p of plan.prestadores) {
      const n = notas[p.clave] ?? [];
      await c.query(`UPDATE prestador SET servicios_completados = $2, calificacion_media = $3 WHERE usuario_id = $1`, [
        id[p.clave],
        completados[p.clave] ?? 0,
        n.length ? +(n.reduce((a, b) => a + b, 0) / n.length).toFixed(2) : null,
      ]);
    }
    await c.query('COMMIT');
    return resumen;
  } catch (error) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    c.release();
  }
}
