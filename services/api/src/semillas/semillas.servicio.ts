import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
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
  porEstado: Record<string, number>;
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
    porEstado: {},
  };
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

    const completados: Record<string, number> = {};
    const notas: Record<string, number[]> = {};
    for (const s of plan.solicitudes) {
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
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO turno (solicitud_id, inicio, fin, prestador_id, estado, creado_en) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          sid,
          new Date(s.inicio),
          new Date(s.inicio + s.horas * HORA),
          s.prestador ? id[s.prestador] : null,
          final.turno,
          new Date(s.creadaEn),
        ],
      );
      resumen.solicitudes++;
      resumen.turnos++;
      resumen.porEstado[final.solicitud] = (resumen.porEstado[final.solicitud] ?? 0) + 1;
      if (final.turno === 'completado' && s.prestador) completados[s.prestador] = (completados[s.prestador] ?? 0) + 1;
      if (s.nota !== null && s.prestador) {
        const cuando = new Date(s.inicio + s.horas * HORA + 3 * HORA);
        await c.query(
          `INSERT INTO calificacion (id, turno_id, solicitud_id, autor_id, autor_rol, destinatario_id, nota, publicar_desde,
             publicada_en, revision, creada_en)
           VALUES ($1, $2, $3, $4, 'cliente', $5, $6, $7, $8, $9, $7)`,
          [
            randomUUID(),
            rows[0]!.id,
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
