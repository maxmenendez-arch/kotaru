import { localHabana } from '@e24/config';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { Cifrador, contextoCampo } from '../cripto/cifrado';
import { CIFRADOR, PG_POOL } from '../db/tokens';
import { generarPdf, type LineaPdf } from '../documentos/pdf';
import { claveIdempotencia, horaRegistro } from '../ejecucion/ejecucion.servicio';
import type { Identidad } from '../identidad/tokens';

const HORA = 3_600_000;
/** Hasta cuándo se aceptan entradas de un turno ya terminado (sincronización tardía sin conexión). */
export const PLAZO_SINCRONIZAR_H = 72;
/** Entradas como mucho por lectura en la API (el PDF admite más). */
const MAX_LISTA = 500;
const MAX_PDF = 2000;

export const TIPOS_BITACORA = [
  'signos_vitales',
  'medicacion',
  'curas',
  'alimentacion',
  'higiene',
  'eliminacion',
  'sueno',
  'movilidad',
  'animo',
  'incidencia',
  'nota',
] as const;
export type TipoBitacora = (typeof TIPOS_BITACORA)[number];

const nota = z.string().trim().min(1).max(1000).optional();
const texto = (max: number) => z.string().trim().min(1).max(max);

/**
 * Plantillas por tipo de servicio (especificación § Bitácora de cuidados). Son registros de lo observado
 * y de lo hecho: la medicación se anota solo si la indicó un médico (`indicadaPor`); la plataforma no
 * aconseja ni prescribe.
 */
export const PLANTILLAS = {
  signos_vitales: z.strictObject({
    tensionSistolica: z.number().int().min(40).max(300).optional(),
    tensionDiastolica: z.number().int().min(20).max(200).optional(),
    pulso: z.number().int().min(20).max(250).optional(),
    temperatura: z.number().min(30).max(45).optional(),
    saturacion: z.number().int().min(50).max(100).optional(),
    frecuenciaRespiratoria: z.number().int().min(4).max(80).optional(),
    glucemia: z.number().min(10).max(1000).optional(),
    nota,
  }),
  medicacion: z.strictObject({
    medicamento: texto(120),
    dosis: texto(60),
    via: texto(40).optional(),
    indicadaPor: texto(120),
    administrada: z.boolean(),
    nota,
  }),
  curas: z.strictObject({ zona: texto(120), descripcion: texto(1000), nota }),
  alimentacion: z.strictObject({
    comida: z.enum(['desayuno', 'almuerzo', 'merienda', 'cena', 'otra']),
    cantidad: z.enum(['nada', 'poco', 'mitad', 'casi_todo', 'todo']),
    liquidosMl: z.number().int().min(0).max(5000).optional(),
    nota,
  }),
  higiene: z.strictObject({
    tipo: z.enum(['bano', 'aseo_parcial', 'bucal', 'cambio_panal', 'otra']),
    nota,
  }),
  /** «Va al baño» (D-115): orina o deposición y cómo. */
  eliminacion: z.strictObject({
    que: z.enum(['orina', 'deposicion', 'ambas']),
    como: z.enum(['inodoro', 'orinal_cuna', 'panal', 'sonda']),
    nota,
  }),
  sueno: z.strictObject({
    horas: z.number().min(0).max(24).optional(),
    calidad: z.enum(['buena', 'regular', 'mala']),
    nota,
  }),
  movilidad: z.strictObject({
    actividad: texto(200),
    ayuda: z.enum(['ninguna', 'parcial', 'total']),
    nota,
  }),
  animo: z.strictObject({
    estado: z.enum(['bien', 'tranquilo', 'triste', 'ansioso', 'agitado', 'confuso']),
    nota,
  }),
  incidencia: z.strictObject({
    gravedad: z.enum(['leve', 'moderada', 'grave']),
    descripcion: texto(2000),
    avisadoA: texto(200).optional(),
  }),
  nota: z.strictObject({ texto: texto(4000) }),
} satisfies Record<TipoBitacora, z.ZodType>;

const MEDIDAS = [
  'tensionSistolica',
  'tensionDiastolica',
  'pulso',
  'temperatura',
  'saturacion',
  'frecuenciaRespiratoria',
  'glucemia',
] as const;

/** Valida los datos con la plantilla de su tipo. Los signos vitales necesitan al menos una medida. */
export function validarDatos(tipo: TipoBitacora, datos: unknown): Record<string, unknown> | null {
  const r = PLANTILLAS[tipo].safeParse(datos);
  if (!r.success) return null;
  const v = r.data as Record<string, unknown>;
  if (tipo === 'signos_vitales' && !MEDIDAS.some((m) => v[m] !== undefined)) return null;
  return v;
}

export const entradaBitacora = z.object({
  /** Identificador que le pone el teléfono a la entrada: el mismo en cada reintento de sincronización. */
  idLocal: claveIdempotencia,
  turnoId: z.uuid(),
  tipo: z.enum(TIPOS_BITACORA),
  datos: z.unknown(),
  /** Cuándo se escribió en el teléfono (sin conexión). */
  registradoEn: z.iso.datetime().optional(),
});
export const loteBitacora = z.object({ entradas: z.array(entradaBitacora).min(1).max(100) });

export const filtroBitacora = z.object({
  desde: z.iso.datetime().optional(),
  hasta: z.iso.datetime().optional(),
  solicitudId: z.uuid().optional(),
  idioma: z.enum(['es', 'en']).optional(),
});

type Idioma = 'es' | 'en';

/** Aviso visible en la app, en la API y en el PDF: la plataforma no da consejo médico. */
export const AVISO_BITACORA: Record<Idioma, string> = {
  es: 'Registro de cuidados. enfermera24 no da consejo médico ni prescribe: ante cualquier duda de salud, consulte a su médico; en una emergencia, llame a los servicios de emergencia.',
  en: 'Care log. enfermera24 does not give medical advice or prescribe: for any health question, ask your doctor; in an emergency, call emergency services.',
};

const NOMBRES_TIPO: Record<Idioma, Record<TipoBitacora, string>> = {
  es: {
    signos_vitales: 'Signos vitales',
    medicacion: 'Medicación (según indicación médica)',
    curas: 'Curas',
    alimentacion: 'Alimentación',
    higiene: 'Higiene',
    eliminacion: 'Baño (orina y deposiciones)',
    sueno: 'Sueño',
    movilidad: 'Movilidad',
    animo: 'Estado de ánimo',
    incidencia: 'Incidencia',
    nota: 'Nota',
  },
  en: {
    signos_vitales: 'Vital signs',
    medicacion: 'Medication (as prescribed)',
    curas: 'Wound care',
    alimentacion: 'Meals',
    higiene: 'Hygiene',
    eliminacion: 'Toilet (urine and stools)',
    sueno: 'Sleep',
    movilidad: 'Mobility',
    animo: 'Mood',
    incidencia: 'Incident',
    nota: 'Note',
  },
};

const CAMPOS: Record<Idioma, Record<string, string>> = {
  es: {
    tensionSistolica: 'Tensión sistólica (mmHg)',
    tensionDiastolica: 'Tensión diastólica (mmHg)',
    pulso: 'Pulso (lpm)',
    temperatura: 'Temperatura (°C)',
    saturacion: 'Saturación (%)',
    frecuenciaRespiratoria: 'Frecuencia respiratoria (rpm)',
    glucemia: 'Glucemia (mg/dL)',
    medicamento: 'Medicamento',
    dosis: 'Dosis',
    via: 'Vía',
    indicadaPor: 'Indicada por',
    administrada: 'Administrada',
    zona: 'Zona',
    descripcion: 'Descripción',
    comida: 'Comida',
    cantidad: 'Cantidad',
    liquidosMl: 'Líquidos (ml)',
    tipo: 'Tipo',
    horas: 'Horas',
    calidad: 'Calidad',
    actividad: 'Actividad',
    ayuda: 'Ayuda',
    estado: 'Estado',
    gravedad: 'Gravedad',
    avisadoA: 'Se avisó a',
    texto: 'Texto',
    que: 'Qué',
    como: 'Cómo',
    nota: 'Nota',
  },
  en: {
    tensionSistolica: 'Systolic pressure (mmHg)',
    tensionDiastolica: 'Diastolic pressure (mmHg)',
    pulso: 'Pulse (bpm)',
    temperatura: 'Temperature (°C)',
    saturacion: 'Oxygen saturation (%)',
    frecuenciaRespiratoria: 'Respiratory rate (bpm)',
    glucemia: 'Blood glucose (mg/dL)',
    medicamento: 'Medication',
    dosis: 'Dose',
    via: 'Route',
    indicadaPor: 'Prescribed by',
    administrada: 'Given',
    zona: 'Area',
    descripcion: 'Description',
    comida: 'Meal',
    cantidad: 'Amount',
    liquidosMl: 'Fluids (ml)',
    tipo: 'Type',
    horas: 'Hours',
    calidad: 'Quality',
    actividad: 'Activity',
    ayuda: 'Help',
    estado: 'State',
    gravedad: 'Severity',
    avisadoA: 'Reported to',
    texto: 'Text',
    que: 'What',
    como: 'How',
    nota: 'Note',
  },
};

const T = {
  es: {
    titulo: 'Bitácora de cuidados',
    paciente: 'Paciente',
    periodo: 'Periodo',
    todo: 'todas las entradas',
    generado: 'Generado',
    vacia: 'Sin entradas en este periodo.',
    si: 'sí',
    no: 'no',
    al: 'al',
    pie: 'Documento generado por enfermera24 (LEHA, S.U.R.L.). Confidencial: contiene datos de salud.',
  },
  en: {
    titulo: 'Care log',
    paciente: 'Patient',
    periodo: 'Period',
    todo: 'all entries',
    generado: 'Generated',
    vacia: 'No entries in this period.',
    si: 'yes',
    no: 'no',
    al: 'to',
    pie: 'Document generated by enfermera24 (LEHA, S.U.R.L.). Confidential: contains health data.',
  },
} as const;

/** «DD/MM/AAAA HH:MM» en hora de La Habana. */
export function fechaHabana(ms: number): string {
  const l = localHabana(ms);
  const [a, m, d] = l.fecha.split('-');
  return `${d}/${m}/${a} ${String(l.hora).padStart(2, '0')}:${String(l.minuto).padStart(2, '0')}`;
}

/** Parte un texto largo en renglones de como mucho `ancho` caracteres (por palabras). */
export function partir(textoLargo: string, ancho = 90): string[] {
  const renglones: string[] = [];
  for (const parrafo of textoLargo.split(/\r?\n/)) {
    let actual = '';
    for (const palabra of parrafo.split(/\s+/).filter(Boolean)) {
      for (let p = palabra; p.length; p = p.slice(ancho)) {
        const trozo = p.slice(0, ancho);
        if (!actual) actual = trozo;
        else if (actual.length + 1 + trozo.length <= ancho) actual += ` ${trozo}`;
        else {
          renglones.push(actual);
          actual = trozo;
        }
      }
    }
    renglones.push(actual);
  }
  return renglones;
}

export interface EntradaLegible {
  tipo: TipoBitacora;
  datos: Record<string, unknown>;
  creadoEn: number;
  autor: string;
}

export interface DatosPdfBitacora {
  paciente: string;
  desde?: number;
  hasta?: number;
  generado: number;
  entradas: EntradaLegible[];
  idioma: Idioma;
}

function valorLegible(v: unknown, idioma: Idioma): string {
  if (typeof v === 'boolean') return v ? T[idioma].si : T[idioma].no;
  if (typeof v === 'number') return idioma === 'es' ? String(v).replace('.', ',') : String(v);
  return String(v).replaceAll('_', ' ');
}

/** Líneas del PDF de la bitácora (separadas del PDF para probarlas por su texto). */
export function lineasBitacora(d: DatosPdfBitacora): LineaPdf[] {
  const t = T[d.idioma];
  const periodo =
    d.desde || d.hasta
      ? `${d.desde ? fechaHabana(d.desde) : '...'} ${t.al} ${d.hasta ? fechaHabana(d.hasta) : '...'}`
      : t.todo;
  const lineas: LineaPdf[] = [
    { texto: 'enfermera24', tam: 18, negrita: true },
    { texto: t.titulo, tam: 14, negrita: true, antes: 6 },
    { texto: `${t.paciente}: ${d.paciente}`, antes: 8 },
    { texto: `${t.periodo}: ${periodo}` },
    { texto: `${t.generado}: ${fechaHabana(d.generado)}` },
    ...partir(AVISO_BITACORA[d.idioma], 95).map((texto, i) => ({ texto, tam: 10, negrita: true, antes: i ? 0 : 8 })),
  ];
  if (!d.entradas.length) lineas.push({ texto: t.vacia, antes: 12 });
  for (const e of d.entradas) {
    lineas.push({
      texto: `${fechaHabana(e.creadoEn)} - ${NOMBRES_TIPO[d.idioma][e.tipo]} - ${e.autor}`,
      negrita: true,
      antes: 10,
    });
    for (const [campo, valor] of Object.entries(e.datos)) {
      if (valor === undefined) continue;
      const etiqueta = CAMPOS[d.idioma][campo] ?? campo;
      partir(`${etiqueta}: ${valorLegible(valor, d.idioma)}`, 88).forEach((texto, i) =>
        lineas.push({ texto: `${i ? '      ' : '   '}${texto}`, tam: 10 }),
      );
    }
  }
  lineas.push({ texto: t.pie, tam: 8, antes: 14 });
  return lineas;
}

type ResultadoEntrada =
  | { idLocal: string; estado: 'creada' | 'duplicada'; id: string }
  | { idLocal: string; estado: 'rechazada'; error: string };

interface TurnoBitacora {
  id: string;
  solicitud_id: string;
  paciente_id: string;
  prestador_id: string | null;
  estado: string;
  inicio: Date;
  fin: Date;
  checkout_en: Date | null;
}

interface FilaEntrada {
  id: string;
  turno_id: string;
  solicitud_id: string;
  tipo: TipoBitacora;
  datos_cifrados: string;
  creado_en: Date;
  recibido_en: Date;
  autor_id: string;
  autor: string | null;
}

const PERSONAL = ['coordinador', 'soporte', 'administrador'] as const;

/**
 * Bitácora de cuidados (F1-26, D-47). El prestador del turno escribe entradas con plantilla por tipo,
 * también sin conexión: cada entrada lleva el identificador que le puso el teléfono y sincronizarla
 * otra vez no la duplica. El contenido va cifrado por campo. La ven el cliente, la familia observadora
 * activa, el personal (queda en la auditoría) y los prestadores que atendieron esa solicitud.
 */
@Injectable()
export class BitacoraServicio {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CIFRADOR) private readonly cifrador: Cifrador,
  ) {}

  /** Sincroniza un lote del teléfono. Cada entrada sale por separado: creada, duplicada o rechazada. */
  async sincronizar(yo: Identidad, lote: z.infer<typeof loteBitacora>, ahora = Date.now()) {
    const turnos = new Map<string, TurnoBitacora | null>();
    const resultados: ResultadoEntrada[] = [];
    for (const e of lote.entradas) {
      if (!turnos.has(e.turnoId)) turnos.set(e.turnoId, await this.turno(e.turnoId));
      resultados.push(await this.guardar(yo, e, turnos.get(e.turnoId) ?? null, ahora));
    }
    return { resultados };
  }

  private async guardar(
    yo: Identidad,
    e: z.infer<typeof entradaBitacora>,
    t: TurnoBitacora | null,
    ahora: number,
  ): Promise<ResultadoEntrada> {
    const previa = await this.pool.query<{ id: string }>(
      'SELECT id FROM bitacora_entrada WHERE autor_id = $1 AND id_local = $2',
      [yo.usuarioId, e.idLocal],
    );
    if (previa.rows[0]) return { idLocal: e.idLocal, estado: 'duplicada', id: previa.rows[0].id };
    const rechazo = (error: string): ResultadoEntrada => ({ idLocal: e.idLocal, estado: 'rechazada', error });
    if (!t) return rechazo('turno_no_encontrado');
    if (t.prestador_id !== yo.usuarioId) return rechazo('turno_ajeno');
    if (!['en_curso', 'completado'].includes(t.estado)) return rechazo('turno_sin_bitacora');
    const cierre = (t.checkout_en ?? t.fin).getTime() + PLAZO_SINCRONIZAR_H * HORA;
    if (ahora > cierre) return rechazo('bitacora_cerrada');
    const datos = validarDatos(e.tipo, e.datos);
    if (!datos) return rechazo('datos_invalidos');

    const id = randomUUID();
    const creadoEn = horaRegistro(e.registradoEn, ahora, t.inicio.getTime() - 2 * HORA);
    const r = await this.pool.query<{ id: string }>(
      `INSERT INTO bitacora_entrada (id, autor_id, id_local, turno_id, solicitud_id, paciente_id, tipo, datos_cifrados, creado_en, recibido_en)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (autor_id, id_local) DO NOTHING RETURNING id`,
      [
        id,
        yo.usuarioId,
        e.idLocal,
        t.id,
        t.solicitud_id,
        t.paciente_id,
        e.tipo,
        this.cifrador.cifrarJson(datos, contextoCampo('bitacora', id, 'datos')),
        new Date(creadoEn),
        new Date(ahora),
      ],
    );
    if (r.rows[0]) return { idLocal: e.idLocal, estado: 'creada', id };
    // Llegó a la vez por otra conexión (reintento concurrente): la que quedó es la buena.
    const otra = await this.pool.query<{ id: string }>(
      'SELECT id FROM bitacora_entrada WHERE autor_id = $1 AND id_local = $2',
      [yo.usuarioId, e.idLocal],
    );
    return { idLocal: e.idLocal, estado: 'duplicada', id: otra.rows[0]!.id };
  }

  /** Entradas del paciente (más antiguas primero), descifradas, con el aviso de que no es consejo médico. */
  async listar(yo: Identidad, pacienteId: string, f: z.infer<typeof filtroBitacora>) {
    const filas = await this.leer(yo, pacienteId, f, MAX_LISTA);
    const idioma: Idioma = f.idioma ?? 'es';
    return {
      aviso: AVISO_BITACORA[idioma],
      entradas: filas.map((e) => ({
        id: e.id,
        turnoId: e.turno_id,
        solicitudId: e.solicitud_id,
        tipo: e.tipo,
        datos: this.datos(e),
        creadoEn: e.creado_en.toISOString(),
        recibidoEn: e.recibido_en.toISOString(),
        autor: { id: e.autor_id, nombre: e.autor },
      })),
    };
  }

  /** PDF de la bitácora (es/en) con el aviso visible arriba. */
  async pdf(yo: Identidad, pacienteId: string, f: z.infer<typeof filtroBitacora>, ahora = Date.now()) {
    const filas = await this.leer(yo, pacienteId, f, MAX_PDF);
    const p = await this.pool.query<{ nombre: string }>('SELECT nombre FROM paciente WHERE id = $1', [pacienteId]);
    const idioma: Idioma = f.idioma ?? 'es';
    return generarPdf(
      lineasBitacora({
        paciente: p.rows[0]!.nombre,
        desde: f.desde ? Date.parse(f.desde) : undefined,
        hasta: f.hasta ? Date.parse(f.hasta) : undefined,
        generado: ahora,
        idioma,
        entradas: filas.map((e) => ({
          tipo: e.tipo,
          datos: this.datos(e),
          creadoEn: e.creado_en.getTime(),
          autor: e.autor ?? '-',
        })),
      }),
      T[idioma].titulo,
    );
  }

  private datos(e: FilaEntrada): Record<string, unknown> {
    return this.cifrador.descifrarJson(e.datos_cifrados, contextoCampo('bitacora', e.id, 'datos'));
  }

  /** Comprueba el acceso y devuelve las filas. El prestador solo ve las solicitudes en las que tuvo un turno. */
  private async leer(yo: Identidad, pacienteId: string, f: z.infer<typeof filtroBitacora>, limite: number) {
    if (!z.uuid().safeParse(pacienteId).success) throw new NotFoundException({ error: 'paciente_no_encontrado' });
    const p = await this.pool.query<{ cliente_id: string }>('SELECT cliente_id FROM paciente WHERE id = $1', [
      pacienteId,
    ]);
    if (!p.rows[0]) throw new NotFoundException({ error: 'paciente_no_encontrado' });
    const rolPersonal = PERSONAL.find((r) => yo.roles.includes(r));
    let soloPrestador = false;
    if (rolPersonal) {
      await this.pool.query(
        `INSERT INTO auditoria (actor, actor_rol, accion, entidad, entidad_id) VALUES ($1, $2, 'bitacora_leida', 'paciente', $3)`,
        [yo.usuarioId, rolPersonal, pacienteId],
      );
    } else if (p.rows[0].cliente_id !== yo.usuarioId) {
      const familiar = await this.pool.query(
        `SELECT 1 FROM familiar_observador
          WHERE paciente_id = $1 AND usuario_id = $2 AND estado = 'activo' AND 'bitacora' = ANY (permisos)`,
        [pacienteId, yo.usuarioId],
      );
      if (!familiar.rowCount) {
        if (!yo.roles.includes('prestador')) throw new ForbiddenException({ error: 'paciente_ajeno' });
        soloPrestador = true;
      }
    }
    const condiciones = ['e.paciente_id = $1'];
    const valores: unknown[] = [pacienteId];
    const agregar = (sql: string, v: unknown) => {
      valores.push(v);
      condiciones.push(sql.replace('?', `$${valores.length}`));
    };
    if (soloPrestador)
      agregar('e.solicitud_id IN (SELECT solicitud_id FROM turno WHERE prestador_id = ?)', yo.usuarioId);
    if (f.desde) agregar('e.creado_en >= ?', new Date(f.desde));
    if (f.hasta) agregar('e.creado_en <= ?', new Date(f.hasta));
    if (f.solicitudId) agregar('e.solicitud_id = ?', f.solicitudId);
    if (soloPrestador) {
      const tuvo = await this.pool.query(
        `SELECT 1 FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE s.paciente_id = $1 AND t.prestador_id = $2`,
        [pacienteId, yo.usuarioId],
      );
      if (!tuvo.rowCount) throw new ForbiddenException({ error: 'paciente_ajeno' });
    }
    valores.push(limite);
    const r = await this.pool.query<FilaEntrada>(
      `SELECT e.id, e.turno_id, e.solicitud_id, e.tipo, e.datos_cifrados, e.creado_en, e.recibido_en, e.autor_id,
              pr.nombre AS autor
         FROM bitacora_entrada e LEFT JOIN prestador pr ON pr.usuario_id = e.autor_id
        WHERE ${condiciones.join(' AND ')}
        ORDER BY e.creado_en, e.recibido_en LIMIT $${valores.length}`,
      valores,
    );
    return r.rows;
  }

  private async turno(turnoId: string): Promise<TurnoBitacora | null> {
    const r = await this.pool.query<TurnoBitacora>(
      `SELECT t.id, t.solicitud_id, s.paciente_id, t.prestador_id, t.estado, t.inicio, t.fin, t.checkout_en
         FROM turno t JOIN solicitud s ON s.id = t.solicitud_id WHERE t.id = $1`,
      [turnoId],
    );
    return r.rows[0] ?? null;
  }
}
