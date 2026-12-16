/**
 * Bitácora de un toque durante el turno (D-115): qué se puede anotar, con qué opciones y cómo se
 * arma lo que se envía. Copia las plantillas de `services/api/src/bitacora/bitacora.servicio.ts` (la
 * API vuelve a validar todo; esto solo evita guardar en la cola algo que seguro se rechaza).
 * Sin React ni red, para probarlo solo.
 */

/** En el orden de los botones: lo más frecuente primero. «Incidencia» va por «Reportar un problema». */
export const TIPOS_RAPIDOS = [
  'medicacion',
  'alimentacion',
  'eliminacion',
  'sueno',
  'higiene',
  'signos_vitales',
  'movilidad',
  'animo',
  'curas',
  'nota',
] as const;
export type TipoRapido = (typeof TIPOS_RAPIDOS)[number];

export const OPCIONES = {
  comida: ['desayuno', 'almuerzo', 'merienda', 'cena', 'otra'],
  cantidad: ['nada', 'poco', 'mitad', 'casi_todo', 'todo'],
  que: ['orina', 'deposicion', 'ambas'],
  como: ['inodoro', 'orinal_cuna', 'panal', 'sonda'],
  calidad: ['buena', 'regular', 'mala'],
  tipo: ['bano', 'aseo_parcial', 'bucal', 'cambio_panal', 'otra'],
  ayuda: ['ninguna', 'parcial', 'total'],
  estado: ['bien', 'tranquilo', 'triste', 'ansioso', 'agitado', 'confuso'],
} as const;
export type CampoOpciones = keyof typeof OPCIONES;

/** Medidas de signos vitales con sus límites (los mismos que la API). */
export const MEDIDAS = {
  tensionSistolica: { min: 40, max: 300, entero: true },
  tensionDiastolica: { min: 20, max: 200, entero: true },
  pulso: { min: 20, max: 250, entero: true },
  temperatura: { min: 30, max: 45, entero: false },
  saturacion: { min: 50, max: 100, entero: true },
  frecuenciaRespiratoria: { min: 4, max: 80, entero: true },
  glucemia: { min: 10, max: 1000, entero: false },
} as const;
export type Medida = keyof typeof MEDIDAS;

/** Lo que se escribe en el formulario, todo como texto (así llega de los campos). */
export type Formulario = Record<string, string>;

/** Comida que toca según la hora de La Habana (para no tener que elegirla casi nunca). */
export function comidaPorHora(hora: number): (typeof OPCIONES.comida)[number] {
  if (hora >= 5 && hora < 10) return 'desayuno';
  if (hora >= 11 && hora < 15) return 'almuerzo';
  if (hora >= 15 && hora < 18) return 'merienda';
  if (hora >= 18 && hora < 22) return 'cena';
  return 'otra';
}

/** Valores de partida de cada formulario: lo más habitual ya marcado. */
export function formularioInicial(tipo: TipoRapido, hora: number, ultimaMedicacion?: Formulario): Formulario {
  switch (tipo) {
    case 'medicacion':
      return {
        medicamento: ultimaMedicacion?.medicamento ?? '',
        dosis: ultimaMedicacion?.dosis ?? '',
        via: ultimaMedicacion?.via ?? '',
        indicadaPor: ultimaMedicacion?.indicadaPor ?? '',
        administrada: 'si',
      };
    case 'alimentacion':
      return { comida: comidaPorHora(hora), cantidad: 'todo', liquidosMl: '' };
    case 'eliminacion':
      return { que: 'orina', como: 'inodoro' };
    case 'sueno':
      return { calidad: 'buena', horas: '' };
    case 'higiene':
      return { tipo: 'aseo_parcial' };
    case 'movilidad':
      return { actividad: '', ayuda: 'ninguna' };
    case 'animo':
      return { estado: 'bien' };
    default:
      return {};
  }
}

const texto = (v: string | undefined, max: number) => {
  const s = (v ?? '').trim();
  return s.length > 0 && s.length <= max ? s : null;
};
const opcional = (v: string | undefined, max: number) => {
  const s = (v ?? '').trim();
  if (!s) return undefined;
  return s.length <= max ? s : null;
};
/** Número escrito con coma o punto; undefined si está vacío y null si no vale. */
function numero(v: string | undefined, min: number, max: number, entero: boolean): number | undefined | null {
  const s = (v ?? '').trim().replace(',', '.');
  if (!s) return undefined;
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (n < min || n > max || (entero && !Number.isInteger(n))) return null;
  return n;
}
const de = <C extends CampoOpciones>(campo: C, v: string | undefined) =>
  (OPCIONES[campo] as readonly string[]).includes(v ?? '') ? v! : null;

/**
 * Datos para la API (`{ tipo, datos }` de la plantilla) o null si falta algo o algo no vale.
 * La nota es opcional en todas menos en «nota».
 */
export function datosEntrada(tipo: TipoRapido, f: Formulario): Record<string, unknown> | null {
  const nota = opcional(f.nota, 1000);
  if (nota === null) return null;
  const conNota = (d: Record<string, unknown>) => (nota ? { ...d, nota } : d);
  switch (tipo) {
    case 'medicacion': {
      const medicamento = texto(f.medicamento, 120);
      const dosis = texto(f.dosis, 60);
      const indicadaPor = texto(f.indicadaPor, 120);
      const via = opcional(f.via, 40);
      if (!medicamento || !dosis || !indicadaPor || via === null) return null;
      if (f.administrada !== 'si' && f.administrada !== 'no') return null;
      return conNota({
        medicamento,
        dosis,
        ...(via ? { via } : {}),
        indicadaPor,
        administrada: f.administrada === 'si',
      });
    }
    case 'alimentacion': {
      const comida = de('comida', f.comida);
      const cantidad = de('cantidad', f.cantidad);
      const liquidosMl = numero(f.liquidosMl, 0, 5000, true);
      if (!comida || !cantidad || liquidosMl === null) return null;
      return conNota({ comida, cantidad, ...(liquidosMl !== undefined ? { liquidosMl } : {}) });
    }
    case 'eliminacion': {
      const que = de('que', f.que);
      const como = de('como', f.como);
      return que && como ? conNota({ que, como }) : null;
    }
    case 'sueno': {
      const calidad = de('calidad', f.calidad);
      const horas = numero(f.horas, 0, 24, false);
      if (!calidad || horas === null) return null;
      return conNota({ ...(horas !== undefined ? { horas } : {}), calidad });
    }
    case 'higiene': {
      const t = de('tipo', f.tipo);
      return t ? conNota({ tipo: t }) : null;
    }
    case 'signos_vitales': {
      const medidas: Record<string, number> = {};
      for (const [m, l] of Object.entries(MEDIDAS)) {
        const n = numero(f[m], l.min, l.max, l.entero);
        if (n === null) return null;
        if (n !== undefined) medidas[m] = n;
      }
      // Al menos una medida, como pide la API.
      return Object.keys(medidas).length ? conNota(medidas) : null;
    }
    case 'movilidad': {
      const actividad = texto(f.actividad, 200);
      const ayuda = de('ayuda', f.ayuda);
      return actividad && ayuda ? conNota({ actividad, ayuda }) : null;
    }
    case 'animo': {
      const estado = de('estado', f.estado);
      return estado ? conNota({ estado }) : null;
    }
    case 'curas': {
      const zona = texto(f.zona, 120);
      const descripcion = texto(f.descripcion, 1000);
      return zona && descripcion ? conNota({ zona, descripcion }) : null;
    }
    case 'nota': {
      const t = texto(f.texto, 4000);
      return t ? { texto: t } : null;
    }
  }
}

/** La última medicación anotada en este turno (para repetirla con un toque). */
export function ultimaMedicacion(
  ops: readonly { tipo: string; turnoId: string; cuerpo: Record<string, unknown> }[],
  turnoId: string,
): Formulario | undefined {
  for (let i = ops.length - 1; i >= 0; i--) {
    const o = ops[i]!;
    if (o.tipo !== 'bitacora' || o.turnoId !== turnoId || o.cuerpo.tipo !== 'medicacion') continue;
    const d = o.cuerpo.datos as Record<string, unknown>;
    return {
      medicamento: String(d.medicamento ?? ''),
      dosis: String(d.dosis ?? ''),
      via: d.via ? String(d.via) : '',
      indicadaPor: String(d.indicadaPor ?? ''),
    };
  }
  return undefined;
}
