/**
 * Guion del prototipo navegable (F0-06). Datos FICTICIOS: personas, direcciones y precios son
 * de ejemplo y no son ofertas. Una decisión por pantalla. Textos solo en español porque es un
 * prototipo interno; los de producto irán en @e24/textos y los revisará el abogado.
 */
export type Lado = 'cliente' | 'prestador';

interface Base {
  id: string;
  lado: Lado;
  /** Paso del proceso de pedir (0-4) para el indicador «Paso n de 5». */
  paso?: number;
}

export interface Opcion {
  valor: string;
  etiqueta: string;
  detalle?: string;
  siguiente: string;
}

export interface PantallaDecision extends Base {
  tipo: 'decision';
  pregunta: string;
  descripcion?: string;
  opciones: Opcion[];
}

export interface CampoGuion {
  id: string;
  etiqueta: string;
  ayuda?: string;
  tipo?: 'text' | 'tel' | 'number' | 'datetime-local';
  valor?: string;
  modoTeclado?: 'numeric' | 'decimal' | 'text';
}

export interface PantallaFormulario extends Base {
  tipo: 'formulario';
  titulo: string;
  descripcion?: string;
  campos: CampoGuion[];
  accion: { etiqueta: string; siguiente: string };
}

export interface PantallaInformacion extends Base {
  tipo: 'informacion';
  titulo: string;
  aviso?: { tipo: 'info' | 'exito' | 'atencion' | 'peligro'; texto: string };
  filas?: Array<[string, string]>;
  lista?: string[];
  accion?: { etiqueta: string; siguiente: string };
  secundaria?: { etiqueta: string; siguiente: string };
}

export type Pantalla = PantallaDecision | PantallaFormulario | PantallaInformacion;

export const PASOS_CLIENTE = ['Servicio', 'Paciente', 'Horario', 'Lugar', 'Pago'] as const;

export const INICIO = 'inicio';

export const guion: Pantalla[] = [
  {
    id: INICIO,
    lado: 'cliente',
    tipo: 'decision',
    pregunta: '¿Qué parte del prototipo quiere ver?',
    descripcion: 'Prototipo con datos ficticios. Nada de lo que elija se guarda ni se cobra.',
    opciones: [
      {
        valor: 'cliente',
        etiqueta: 'Familia que pide',
        detalle: 'Pedir, pagar y seguir el cuidado',
        siguiente: 'servicio',
      },
      {
        valor: 'prestador',
        etiqueta: 'Enfermera o cuidador',
        detalle: 'Oferta, llegada, bitácora y salida',
        siguiente: 'oferta',
      },
    ],
  },
  // ——— Cliente: los 5 pasos ———
  {
    id: 'servicio',
    lado: 'cliente',
    paso: 0,
    tipo: 'decision',
    pregunta: '¿Qué necesita?',
    opciones: [
      {
        valor: 'enfermeria',
        etiqueta: 'Cuidados básicos de enfermería',
        detalle: 'Medicación, curas sencillas, signos vitales',
        siguiente: 'paciente',
      },
      {
        valor: 'cuidado',
        etiqueta: 'Cuidado de la persona',
        detalle: 'Compañía, aseo, comidas, movilización',
        siguiente: 'paciente',
      },
    ],
  },
  {
    id: 'paciente',
    lado: 'cliente',
    paso: 1,
    tipo: 'decision',
    pregunta: '¿Para quién es?',
    opciones: [
      { valor: 'caridad', etiqueta: 'Caridad, 82 años', detalle: 'Encamada · diabetes', siguiente: 'horario' },
      { valor: 'nuevo', etiqueta: 'Otra persona', detalle: 'La añade en un minuto', siguiente: 'paciente-nuevo' },
    ],
  },
  {
    id: 'paciente-nuevo',
    lado: 'cliente',
    paso: 1,
    tipo: 'formulario',
    titulo: 'Nueva persona',
    descripcion: 'Solo lo necesario para cuidarla bien. La información de salud va cifrada.',
    campos: [
      { id: 'nombre', etiqueta: 'Nombre', valor: 'Ramón' },
      { id: 'anio', etiqueta: 'Año de nacimiento', tipo: 'number', modoTeclado: 'numeric', valor: '1941' },
    ],
    accion: { etiqueta: 'Seguir', siguiente: 'horario' },
  },
  {
    id: 'horario',
    lado: 'cliente',
    paso: 2,
    tipo: 'decision',
    pregunta: '¿Cuándo lo necesita?',
    opciones: [
      { valor: 'noche', etiqueta: 'Esta noche', detalle: 'De 8:00 p. m. a 8:00 a. m. (12 h)', siguiente: 'lugar' },
      { valor: 'manana', etiqueta: 'Mañana de día', detalle: 'De 8:00 a. m. a 8:00 p. m. (12 h)', siguiente: 'lugar' },
      {
        valor: 'plan',
        etiqueta: 'Varios días',
        detalle: 'Plan de 7, 15 o 30 días con la misma persona',
        siguiente: 'lugar',
      },
    ],
  },
  {
    id: 'lugar',
    lado: 'cliente',
    paso: 3,
    tipo: 'decision',
    pregunta: '¿Dónde será el cuidado?',
    opciones: [
      {
        valor: 'casa',
        etiqueta: 'En la casa',
        detalle: 'Calle 23 e/ L y M, Vedado, Plaza de la Revolución',
        siguiente: 'pago',
      },
      { valor: 'hospital', etiqueta: 'En un hospital', detalle: 'Le pedimos sala y cama', siguiente: 'pago' },
    ],
  },
  {
    id: 'pago',
    lado: 'cliente',
    paso: 4,
    tipo: 'informacion',
    titulo: 'Revise y pague',
    filas: [
      ['Servicio', 'Cuidados básicos de enfermería'],
      ['Para', 'Caridad, 82 años'],
      ['Cuándo', 'Esta noche, 8:00 p. m. a 8:00 a. m.'],
      ['Dónde', 'Calle 23 e/ L y M, Vedado'],
      ['Precio cerrado', '54,00 USD (ejemplo)'],
    ],
    aviso: {
      tipo: 'info',
      texto: 'Si nadie acepta, le devolvemos todo. Precio de ejemplo: las tarifas reales aún no están fijadas.',
    },
    accion: { etiqueta: 'Pagar con tarjeta', siguiente: 'buscando' },
  },
  {
    id: 'buscando',
    lado: 'cliente',
    tipo: 'informacion',
    titulo: 'Pago recibido. Buscando a la persona adecuada',
    aviso: { tipo: 'exito', texto: 'Le avisaremos por SMS y aquí en cuanto alguien acepte.' },
    lista: [
      'Se ofrece el turno a una persona cada vez, por orden justo.',
      'Si falta poco tiempo, la coordinación busca por teléfono.',
    ],
    accion: { etiqueta: 'Ver la asignación', siguiente: 'asignada' },
  },
  {
    id: 'asignada',
    lado: 'cliente',
    tipo: 'informacion',
    titulo: 'Mayra cuidará a Caridad esta noche',
    filas: [
      ['Quién', 'Mayra, enfermera verificada'],
      ['Llega', 'Hacia las 7:45 p. m.'],
      ['Código de llegada', '4 8 1 6'],
    ],
    aviso: { tipo: 'atencion', texto: 'Dele el código solo cuando esté en la puerta. Así sabemos que llegó.' },
    accion: { etiqueta: 'Seguir el cuidado', siguiente: 'seguimiento' },
  },
  {
    id: 'seguimiento',
    lado: 'cliente',
    tipo: 'informacion',
    titulo: 'Así va la noche',
    lista: [
      '7:47 p. m. · Mayra llegó (código correcto)',
      '8:30 p. m. · Tensión 130/80, pulso 76, temperatura 36,6 °C',
      '9:00 p. m. · Medicación de la noche dada',
      '11:15 p. m. · Duerme tranquila',
    ],
    aviso: {
      tipo: 'info',
      texto: 'Para cualquier urgencia médica llame al 104. El botón de ayuda avisa a la coordinación.',
    },
    accion: { etiqueta: 'Volver al inicio', siguiente: INICIO },
  },
  // ——— Prestador ———
  {
    id: 'oferta',
    lado: 'prestador',
    tipo: 'decision',
    pregunta: 'Turno nuevo para usted',
    descripcion:
      'Vedado · hoy de 8:00 p. m. a 8:00 a. m. · 12 h · mujer de 82 años, encamada · cobra 43,20 USD (ejemplo). Responda en 60 min.',
    opciones: [
      {
        valor: 'aceptar',
        etiqueta: 'Aceptar el turno',
        detalle: 'Verá la dirección al aceptar',
        siguiente: 'aceptado',
      },
      { valor: 'rechazar', etiqueta: 'No puedo', siguiente: 'rechazo' },
    ],
  },
  {
    id: 'rechazo',
    lado: 'prestador',
    tipo: 'decision',
    pregunta: '¿Por qué no puede?',
    descripcion: 'Enfermedad o emergencia no cuentan en su contra.',
    opciones: [
      { valor: 'enfermedad', etiqueta: 'Estoy enferma', siguiente: 'oferta' },
      { valor: 'emergencia', etiqueta: 'Tengo una emergencia', siguiente: 'oferta' },
      { valor: 'otro_trabajo', etiqueta: 'Tengo otro trabajo', siguiente: 'oferta' },
    ],
  },
  {
    id: 'aceptado',
    lado: 'prestador',
    tipo: 'informacion',
    titulo: 'Turno aceptado',
    filas: [
      ['Dirección', 'Calle 23 e/ L y M, Vedado, Plaza de la Revolución'],
      ['Paciente', 'Caridad, 82 años · encamada · diabetes'],
      ['Llegada', 'Antes de las 8:00 p. m.'],
    ],
    aviso: { tipo: 'info', texto: 'Funciona sin conexión: lo que anote se envía cuando vuelva la señal.' },
    accion: { etiqueta: 'Ya llegué', siguiente: 'llegada' },
  },
  {
    id: 'llegada',
    lado: 'prestador',
    tipo: 'formulario',
    titulo: 'Pida el código de llegada a la familia',
    descripcion: 'Son 4 cifras. Confirma que llegó a la hora y al lugar correctos.',
    campos: [{ id: 'codigo', etiqueta: 'Código de llegada', tipo: 'text', modoTeclado: 'numeric', valor: '4816' }],
    accion: { etiqueta: 'Empezar el turno', siguiente: 'bitacora' },
  },
  {
    id: 'bitacora',
    lado: 'prestador',
    tipo: 'decision',
    pregunta: '¿Qué quiere anotar?',
    opciones: [
      { valor: 'signos', etiqueta: 'Signos vitales', siguiente: 'signos' },
      { valor: 'medicacion', etiqueta: 'Medicación dada', siguiente: 'anotado' },
      { valor: 'comida', etiqueta: 'Comida o bebida', siguiente: 'anotado' },
      { valor: 'salida', etiqueta: 'Terminar el turno', siguiente: 'salida' },
    ],
  },
  {
    id: 'signos',
    lado: 'prestador',
    tipo: 'formulario',
    titulo: 'Signos vitales',
    campos: [
      { id: 'tension', etiqueta: 'Tensión arterial', ayuda: 'Ej.: 130/80', valor: '130/80' },
      { id: 'pulso', etiqueta: 'Pulso (por minuto)', tipo: 'number', modoTeclado: 'numeric', valor: '76' },
      { id: 'temperatura', etiqueta: 'Temperatura (°C)', modoTeclado: 'decimal', valor: '36,6' },
    ],
    accion: { etiqueta: 'Guardar', siguiente: 'anotado' },
  },
  {
    id: 'anotado',
    lado: 'prestador',
    tipo: 'informacion',
    titulo: 'Anotado',
    aviso: { tipo: 'exito', texto: 'La familia lo ve en su teléfono.' },
    accion: { etiqueta: 'Anotar otra cosa', siguiente: 'bitacora' },
  },
  {
    id: 'salida',
    lado: 'prestador',
    tipo: 'formulario',
    titulo: 'Pida el código de salida a la familia',
    descripcion: 'Así queda constancia de la hora en que terminó.',
    campos: [{ id: 'codigo', etiqueta: 'Código de salida', modoTeclado: 'numeric', valor: '7302' }],
    accion: { etiqueta: 'Terminar el turno', siguiente: 'fin-turno' },
  },
  {
    id: 'fin-turno',
    lado: 'prestador',
    tipo: 'informacion',
    titulo: 'Turno terminado. ¡Gracias, Mayra!',
    filas: [
      ['Horas', '12 h'],
      ['Cobra', '43,20 USD (ejemplo)'],
    ],
    aviso: { tipo: 'info', texto: 'El pago entra en su próxima liquidación.' },
    accion: { etiqueta: 'Volver al inicio', siguiente: INICIO },
  },
];

export const pantallas: Record<string, Pantalla> = Object.fromEntries(guion.map((p) => [p.id, p]));

/** Pantallas a las que se puede ir desde una. */
export function salidas(p: Pantalla): string[] {
  if (p.tipo === 'decision') return p.opciones.map((o) => o.siguiente);
  return [
    p.tipo === 'formulario' ? p.accion.siguiente : p.accion?.siguiente,
    p.tipo === 'informacion' ? p.secundaria?.siguiente : undefined,
  ].filter((x): x is string => !!x);
}
