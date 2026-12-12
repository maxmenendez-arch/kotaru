/**
 * Datos sintéticos de demostración para el piloto de La Habana (F1-43, D-88). Todo es inventado:
 * nombres combinados al azar, teléfonos del tramo reservado `+53 5999 …`, emails `*.invalid` y
 * direcciones con calles reales de cada municipio pero números y apartamentos al azar. Nunca datos
 * reales. Generación pura y reproducible: la misma semilla y la misma fecha dan el mismo plan.
 */

/** Tramo de teléfonos de las semillas: así se reconocen y nunca coinciden con los de las pruebas. */
export const PREFIJO_TELEFONO_SEMILLAS = '+535999';

/** Generador determinista (mulberry32). */
export function azarSemillas(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const NOMBRES_MUJER = [
  'Yanelis',
  'Mayelín',
  'Dayana',
  'Yudith',
  'Marisol',
  'Odalys',
  'Yamilé',
  'Lisandra',
  'Arelys',
  'Niurka',
  'Teresa',
  'Caridad',
  'Mercedes',
  'Rosa María',
  'Ana Luisa',
  'Belkis',
  'Zoila',
  'Migdalia',
  'Iliana',
  'Daylín',
];
const NOMBRES_HOMBRE = [
  'Yoandry',
  'Reinaldo',
  'Osmany',
  'Yusniel',
  'Alexis',
  'Ernesto',
  'Raúl',
  'Orlando',
  'Lázaro',
  'Adalberto',
  'Rolando',
  'Jorge Luis',
  'Pedro Pablo',
  'Yasmany',
  'Rubén',
  'Eusebio',
  'Heriberto',
  'Julio César',
];
const APELLIDOS = [
  'Hernández',
  'Rodríguez',
  'González',
  'Pérez',
  'Díaz',
  'Fernández',
  'Martínez',
  'García',
  'Álvarez',
  'Ramírez',
  'Castillo',
  'Valdés',
  'Cabrera',
  'Suárez',
  'Morales',
  'Delgado',
  'Quintana',
  'Leyva',
  'Betancourt',
  'Fonseca',
  'Echevarría',
  'Cárdenas',
  'Mesa',
  'Peñalver',
  'Oliva',
  'Rosales',
];

/** Municipios del piloto con calles, repartos y un punto aproximado (para la distancia). */
export const MUNICIPIOS_DEMO: Array<{
  municipio: string;
  repartos: string[];
  calles: Array<[string, [string, string]]>;
  lat: number;
  lon: number;
}> = [
  {
    municipio: 'Plaza de la Revolución',
    repartos: ['Vedado', 'Nuevo Vedado', 'Rampa'],
    calles: [
      ['Calle 23', ['L', 'M']],
      ['Línea', ['Paseo', 'A']],
      ['Calle 17', ['B', 'C']],
      ['Calle 26', ['Zapata', '35']],
    ],
    lat: 23.135,
    lon: -82.39,
  },
  {
    municipio: 'Centro Habana',
    repartos: ['Cayo Hueso', 'Los Sitios', 'Colón'],
    calles: [
      ['San Lázaro', ['Belascoaín', 'Gervasio']],
      ['Neptuno', ['Escobar', 'Lealtad']],
      ['Infanta', ['Jovellar', 'San Rafael']],
    ],
    lat: 23.136,
    lon: -82.37,
  },
  {
    municipio: 'La Habana Vieja',
    repartos: ['Catedral', 'Belén', 'San Isidro'],
    calles: [
      ['Obispo', ['Habana', 'Compostela']],
      ['Muralla', ['Cuba', 'San Ignacio']],
      ['Lamparilla', ['Aguiar', 'Habana']],
    ],
    lat: 23.135,
    lon: -82.355,
  },
  {
    municipio: 'Playa',
    repartos: ['Miramar', 'Kohly', 'Buena Vista', 'Siboney'],
    calles: [
      ['5ta Avenida', ['42', '44']],
      ['Calle 41', ['76', '78']],
      ['Calle 60', ['3ra', '5ta']],
    ],
    lat: 23.115,
    lon: -82.43,
  },
  {
    municipio: 'Diez de Octubre',
    repartos: ['Santos Suárez', 'Lawton', 'La Víbora'],
    calles: [
      ['Calzada de 10 de Octubre', ['Santa Catalina', 'Mayía Rodríguez']],
      ['San Mariano', ['Vista Alegre', 'Goss']],
      ['Serrano', ['Durege', 'Zapotes']],
    ],
    lat: 23.095,
    lon: -82.36,
  },
  {
    municipio: 'Cerro',
    repartos: ['Palatino', 'Casino Deportivo', 'Pilar'],
    calles: [
      ['Calzada del Cerro', ['Tulipán', 'Patria']],
      ['Santa Catalina', ['Primelles', 'Boyeros']],
    ],
    lat: 23.11,
    lon: -82.38,
  },
  {
    municipio: 'La Habana del Este',
    repartos: ['Alamar', 'Cojímar', 'Guanabo'],
    calles: [
      ['Avenida 162', ['7ma', '9na']],
      ['Calle 5ta C', ['468', '470']],
    ],
    lat: 23.16,
    lon: -82.27,
  },
  {
    municipio: 'Marianao',
    repartos: ['Pogolotti', 'Los Quemados', 'Coco Solo'],
    calles: [
      ['Avenida 51', ['124', '126']],
      ['Calle 100', ['51', '53']],
    ],
    lat: 23.08,
    lon: -82.43,
  },
];

const ESTADO_GENERAL = [
  'Adulta mayor con hipertensión controlada; necesita ayuda para el baño.',
  'Recuperación tras una operación de cadera; camina con andador.',
  'Diabetes tipo 2; control de glucosa por la mañana.',
  'Deterioro cognitivo leve; necesita compañía y recordatorios.',
  'Encamado; cambios de posición cada dos horas.',
  'Buen estado general; compañía por la noche.',
];
const ALERGIAS = ['Penicilina', 'Ninguna conocida', 'Sulfas', 'Ninguna conocida', 'Mariscos'];
const MOVILIDAD = ['autonomo', 'con_ayuda', 'silla_de_ruedas', 'encamado'] as const;
const PARENTESCOS = ['hija', 'hijo', 'sobrina', 'nieto', 'vecina'];

export interface PrestadorDemo {
  clave: string;
  telefono: string;
  nombre: string;
  sexo: 'mujer' | 'hombre';
  tipo: 'enfermeria' | 'cuidado';
  servicios: string[];
  municipios: string[];
  lat: number;
  lon: number;
  /** Semana tipo: días 1 (lunes) a 7 con su franja. */
  disponibilidad: Array<{ dia: number; desde: string; hasta: string }>;
  aprobadoHaceDias: number;
}

export interface PacienteDemo {
  clave: string;
  nombre: string;
  anioNacimiento: number;
  sexo: 'mujer' | 'hombre';
  salud: {
    movilidad: (typeof MOVILIDAD)[number];
    pesoAproximadoKg: number;
    estadoGeneral: string;
    alergias: string;
  };
  contactoEmergencia: { nombre: string; telefono: string; parentesco: string };
}

export interface ClienteDemo {
  clave: string;
  telefono: string;
  idioma: 'es-CU' | 'en';
  pais: string;
  pacientes: PacienteDemo[];
  direccion: {
    calle: string;
    entreCalles: [string, string];
    numero: string;
    apartamento?: string;
    reparto: string;
    municipio: string;
    provincia: 'La Habana';
    referencia?: string;
  };
}

export type ResultadoDemo = 'completada' | 'calificada' | 'cancelada_cliente' | 'en_curso' | 'asignada' | 'buscando';

export interface SolicitudDemo {
  cliente: string;
  paciente: string;
  prestador: string | null;
  servicio: 'cuidados_basicos_enfermeria' | 'acompanamiento_cuidado';
  modalidad: 'visita' | 'turno_8' | 'turno_12';
  horas: number;
  urgente: boolean;
  formaPago: 'tarjeta' | 'efectivo';
  precioCentavos: number;
  /** Inicio del turno (ms). La solicitud se crea y se paga unos días antes. */
  inicio: number;
  creadaEn: number;
  resultado: ResultadoDemo;
  /** Nota del cliente al prestador (1 a 5) si se calificó. */
  nota: number | null;
}

export interface PlanDemo {
  semilla: number;
  personal: Array<{ clave: string; rol: 'coordinador' | 'finanzas' | 'soporte'; email: string }>;
  prestadores: PrestadorDemo[];
  clientes: ClienteDemo[];
  solicitudes: SolicitudDemo[];
}

const HORA = 3_600_000;
const DIA = 24 * HORA;

/** Precio sintético por hora (centavos de USD); el real sale de @e24/precios al pedir. */
const POR_HORA = { cuidados_basicos_enfermeria: 450, acompanamiento_cuidado: 350 } as const;
const HORAS = { visita: 2, turno_8: 8, turno_12: 12 } as const;

export function generarPlanDemostracion(
  opciones: { semilla?: number; ahora?: number; prestadores?: number; clientes?: number } = {},
): PlanDemo {
  const semilla = opciones.semilla ?? 20_261_212;
  const ahora = opciones.ahora ?? Date.now();
  const r = azarSemillas(semilla);
  const uno = <T>(lista: readonly T[]): T => lista[Math.floor(r() * lista.length)]!;
  const entre = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  let telefono = 0;
  const nuevoTelefono = () => `${PREFIJO_TELEFONO_SEMILLAS}${String(telefono++).padStart(4, '0')}`;
  const nombre = (sexo: 'mujer' | 'hombre') =>
    `${uno(sexo === 'mujer' ? NOMBRES_MUJER : NOMBRES_HOMBRE)} ${uno(APELLIDOS)} ${uno(APELLIDOS)}`;

  const personal: PlanDemo['personal'] = [
    { clave: 'coordinacion', rol: 'coordinador', email: 'coordinacion@demo.enfermera24.invalid' },
    { clave: 'finanzas', rol: 'finanzas', email: 'finanzas@demo.enfermera24.invalid' },
    { clave: 'soporte', rol: 'soporte', email: 'soporte@demo.enfermera24.invalid' },
  ];

  const prestadores: PrestadorDemo[] = [];
  for (let i = 0; i < (opciones.prestadores ?? 12); i++) {
    const sexo = r() < 0.8 ? 'mujer' : 'hombre';
    const tipo = i % 3 === 2 ? 'cuidado' : 'enfermeria';
    const base = MUNICIPIOS_DEMO[i % MUNICIPIOS_DEMO.length]!;
    const vecino = MUNICIPIOS_DEMO[(i + 1) % MUNICIPIOS_DEMO.length]!;
    const manana = r() < 0.5;
    const dias = [1, 2, 3, 4, 5, 6, 7].filter(() => r() < 0.75);
    prestadores.push({
      clave: `p${i + 1}`,
      telefono: nuevoTelefono(),
      nombre: nombre(sexo),
      sexo,
      tipo,
      servicios:
        tipo === 'enfermeria' ? ['cuidados_basicos_enfermeria', 'acompanamiento_cuidado'] : ['acompanamiento_cuidado'],
      municipios: [base.municipio, vecino.municipio],
      lat: +(base.lat + (r() - 0.5) * 0.02).toFixed(4),
      lon: +(base.lon + (r() - 0.5) * 0.02).toFixed(4),
      disponibilidad: (dias.length ? dias : [1, 3, 5]).map((dia) =>
        manana ? { dia, desde: '07:00', hasta: '19:00' } : { dia, desde: '13:00', hasta: '23:00' },
      ),
      aprobadoHaceDias: entre(60, 200),
    });
  }

  const clientes: ClienteDemo[] = [];
  for (let i = 0; i < (opciones.clientes ?? 20); i++) {
    const m = uno(MUNICIPIOS_DEMO);
    const [calle, entreCalles] = uno(m.calles);
    const emigrado = r() < 0.6; // muchos pagan desde fuera por un familiar en La Habana
    const pacientes: PacienteDemo[] = [];
    for (let j = 0; j < (r() < 0.2 ? 2 : 1); j++) {
      const sexo = r() < 0.6 ? 'mujer' : 'hombre';
      pacientes.push({
        clave: `c${i + 1}-${j + 1}`,
        nombre: nombre(sexo),
        anioNacimiento: entre(1932, 1960),
        sexo,
        salud: {
          movilidad: uno(MOVILIDAD),
          pesoAproximadoKg: entre(45, 95),
          estadoGeneral: uno(ESTADO_GENERAL),
          alergias: uno(ALERGIAS),
        },
        contactoEmergencia: {
          nombre: nombre(r() < 0.5 ? 'mujer' : 'hombre'),
          telefono: nuevoTelefono(),
          parentesco: uno(PARENTESCOS),
        },
      });
    }
    clientes.push({
      clave: `c${i + 1}`,
      telefono: nuevoTelefono(),
      idioma: emigrado && r() < 0.25 ? 'en' : 'es-CU',
      pais: emigrado ? uno(['US', 'ES', 'MX', 'CA', 'IT']) : 'CU',
      pacientes,
      direccion: {
        calle,
        entreCalles,
        numero: String(entre(2, 1200)),
        ...(r() < 0.5 ? { apartamento: `Apto. ${entre(1, 12)}${uno(['', 'A', 'B'])}` } : {}),
        reparto: uno(m.repartos),
        municipio: m.municipio,
        provincia: 'La Habana',
        ...(r() < 0.3
          ? { referencia: uno(['Edificio verde, tercer piso', 'Al lado de la bodega', 'Portal con rejas blancas']) }
          : {}),
      },
    });
  }

  // Historial de servicios: los últimos 120 días y los próximos 10. Cada cliente con su prestador
  // habitual del municipio y, a veces, otro; algunos repiten, otros no vuelven.
  const solicitudes: SolicitudDemo[] = [];
  for (const c of clientes) {
    const cercanos = prestadores.filter((p) => p.municipios.includes(c.direccion.municipio));
    const habitual = cercanos.length ? uno(cercanos) : uno(prestadores);
    const veces = entre(1, 6);
    for (let k = 0; k < veces; k++) {
      const paciente = uno(c.pacientes);
      const enfermeria = habitual.tipo === 'enfermeria' && r() < 0.6;
      const servicio = enfermeria ? 'cuidados_basicos_enfermeria' : 'acompanamiento_cuidado';
      const modalidad = uno(['visita', 'turno_8', 'turno_8', 'turno_12'] as const);
      const diaRelativo = entre(-120, 10);
      const hora = modalidad === 'visita' ? entre(8, 16) : uno([7, 8, 19]);
      const inicioDia = Math.floor((ahora + diaRelativo * DIA) / DIA) * DIA;
      const inicio = inicioDia + (hora + 5) * HORA; // hora aproximada de La Habana (UTC-5 o UTC-4): basta para la demostración
      const prestador = r() < 0.8 ? habitual : uno(prestadores);
      let resultado: ResultadoDemo;
      if (inicio + HORAS[modalidad] * HORA < ahora)
        resultado = r() < 0.12 ? 'cancelada_cliente' : r() < 0.55 ? 'calificada' : 'completada';
      else if (inicio <= ahora) resultado = 'en_curso';
      else resultado = r() < 0.7 ? 'asignada' : 'buscando';
      solicitudes.push({
        cliente: c.clave,
        paciente: paciente.clave,
        prestador: resultado === 'buscando' ? null : prestador.clave,
        servicio,
        modalidad,
        horas: HORAS[modalidad],
        urgente: r() < 0.1,
        formaPago: c.pais === 'CU' && r() < 0.5 ? 'efectivo' : 'tarjeta',
        precioCentavos: POR_HORA[servicio] * HORAS[modalidad],
        inicio,
        creadaEn: Math.min(inicio - entre(1, 4) * DIA, ahora - HORA),
        resultado,
        nota: resultado === 'calificada' ? (r() < 0.85 ? entre(4, 5) : entre(2, 3)) : null,
      });
    }
  }
  solicitudes.sort((a, b) => a.inicio - b.inicio);
  return { semilla, personal, prestadores, clientes, solicitudes };
}
