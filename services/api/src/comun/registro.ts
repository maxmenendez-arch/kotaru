import type { LoggerService } from '@nestjs/common';

/**
 * Registro estructurado (F1-41, D-82). Una línea JSON por evento en la salida del contenedor:
 * `{"t":"…","nivel":"info|aviso|error|alerta","origen":"API|worker|…","msg":"…", …campos}`.
 *
 * Nunca lleva datos personales (especificación, «Protección de datos»): los campos con nombres
 * de datos personales o secretos se sustituyen por «[oculto]» y todo texto pasa por `limpiarTexto`,
 * que enmascara teléfonos, emails, tokens, URL de conexión y cadenas largas que parezcan claves.
 * Los identificadores (UUID) sí se registran: solos no identifican a nadie y sirven para seguir un caso.
 *
 * Las líneas de arranque conservan su texto («API <versión> (…) escuchando», «worker … en marcha»,
 * «ALERTA …») dentro de `msg`, para que `docs/DESPLIEGUE.md` y quien lea el registro las sigan encontrando.
 */

export type Nivel = 'info' | 'aviso' | 'error' | 'alerta';

export type Salida = (linea: string, nivel: Nivel) => void;

/** Claves (en minúsculas, sin guiones) cuyo valor nunca se registra. */
const CLAVES_OCULTAS = new Set([
  'telefono',
  'email',
  'correo',
  'destino',
  'nombre',
  'apellidos',
  'nombrecompleto',
  'direccion',
  'lugar',
  'ubicacion',
  'latitud',
  'longitud',
  'lat',
  'lng',
  'lon',
  'salud',
  'alergias',
  'diagnostico',
  'diagnosticos',
  'medicacion',
  'condiciones',
  'notas',
  'nota',
  'texto',
  'comentario',
  'contenido',
  'contrasena',
  'password',
  'token',
  'tokens',
  'acceso',
  'renovacion',
  'secreto',
  'codigo',
  'clave',
  'authorization',
  'cookie',
  'ip',
  'carnet',
  'ci',
  'documento',
  'datos',
  'cuerpo',
  'body',
  'payload',
]);

const MAX_TEXTO = 500;

const normalizar = (clave: string) =>
  clave
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[_\-\s]/g, '')
    .toLowerCase();

/** ¿El nombre del campo es de un dato personal o un secreto? */
export function claveOculta(clave: string): boolean {
  const n = normalizar(clave);
  if (CLAVES_OCULTAS.has(n)) return true;
  return /(telefono|email|correo|contrasena|password|secreto|token|cifrad|direccion|salud|alergi|diagnostic|medicac)/.test(
    n,
  );
}

/**
 * Texto apto para el registro: sin saltos de línea, recortado y con los datos personales y
 * secretos enmascarados. Se aplica a todo mensaje, también a los de errores ajenos (Postgres,
 * Nest, la pasarela), que pueden citar el valor que falló.
 */
export function limpiarTexto(valor: unknown): string {
  const crudo = typeof valor === 'string' ? valor : valor instanceof Error ? valor.message : String(valor);
  return (
    crudo
      // URL de conexión (llevan la contraseña) y credenciales en URL.
      .replace(/\b(postgres(?:ql)?|rediss?|amqps?|https?):\/\/[^\s'"]*@[^\s'"]*/gi, '$1://…')
      .replace(/\b(postgres(?:ql)?|rediss?):\/\/\S*/gi, '$1://…')
      // Tokens: JWT, «Bearer …», campos cifrados de la aplicación.
      .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]')
      .replace(/\bBearer\s+[^\s,;'"]+/gi, 'Bearer [token]')
      .replace(/\be24c\d\.[\w.+/=-]+/g, '[cifrado]')
      // Emails.
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (m) => `${m.slice(0, 1)}••••@${m.split('@')[1]}`)
      // Teléfonos: con prefijo «+» («+53 5 123 4567», «+5351234567»), móviles cubanos de 8 cifras
      // (con o sin 53 delante) y cualquier otra tira de 9 a 15 cifras sueltas. Las fechas y las
      // versiones («2026-12-12», «20261212-1238-fd9ceb4») no se tocan.
      .replace(/\+\d(?:[\s().-]?\d){6,14}/g, (m) => {
        const cifras = m.replace(/\D/g, '');
        return `+${cifras.slice(0, 2)}••••${cifras.slice(-2)}`;
      })
      .replace(
        /(?<![\w.-])(?:53)?[56]\d{7}(?![\w-])|(?<![\w.-])\d{9,15}(?![\w-])/g,
        (m) => `${m.slice(0, 2)}••••${m.slice(-2)}`,
      )
      // Cadenas largas sin espacios que parecen claves o códigos (base64, hex de 40 o más).
      .replace(/[A-Za-z0-9+_=-]{40,}/g, '[oculto]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TEXTO)
  );
}

/** Campos aptos para el registro: solo valores simples, con las claves personales ocultas. */
export function limpiarCampos(campos: Record<string, unknown>, profundidad = 0): Record<string, unknown> {
  const fuera: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(campos)) {
    if (valor === undefined) continue;
    if (claveOculta(clave)) {
      fuera[clave] = '[oculto]';
      continue;
    }
    if (valor === null || typeof valor === 'number' || typeof valor === 'boolean') fuera[clave] = valor;
    else if (typeof valor === 'string') fuera[clave] = limpiarTexto(valor);
    else if (valor instanceof Date) fuera[clave] = valor.toISOString();
    else if (valor instanceof Error) fuera[clave] = limpiarTexto(valor);
    else if (Array.isArray(valor))
      fuera[clave] = valor
        .slice(0, 20)
        .map((v) => (typeof v === 'number' || typeof v === 'boolean' ? v : limpiarTexto(v)));
    else if (typeof valor === 'object' && profundidad < 2)
      fuera[clave] = limpiarCampos(valor as Record<string, unknown>, profundidad + 1);
    else fuera[clave] = '[omitido]';
  }
  return fuera;
}

/** Salida por defecto: stdout para info, stderr para el resto; callada en las pruebas. */
const salidaProceso: Salida = (linea, nivel) => {
  if (process.env.NODE_ENV === 'test') return;
  (nivel === 'info' ? process.stdout : process.stderr).write(`${linea}\n`);
};

let salida: Salida = salidaProceso;

/** Para las pruebas: recoge las líneas en memoria. Devuelve las líneas y la función que restaura. */
export function capturarRegistro(): { lineas: string[]; soltar: () => void } {
  const lineas: string[] = [];
  const anterior = salida;
  salida = (linea) => lineas.push(linea);
  return { lineas, soltar: () => (salida = anterior) };
}

export function escribir(nivel: Nivel, origen: string, mensaje: unknown, campos: Record<string, unknown> = {}): void {
  const linea = {
    t: new Date().toISOString(),
    nivel,
    origen: limpiarTexto(origen).slice(0, 40),
    msg: limpiarTexto(mensaje),
    ...limpiarCampos(campos),
  };
  try {
    salida(JSON.stringify(linea), nivel);
  } catch {
    /* el registro nunca tumba el proceso */
  }
}

export interface Registro {
  info(mensaje: unknown, campos?: Record<string, unknown>): void;
  aviso(mensaje: unknown, campos?: Record<string, unknown>): void;
  error(mensaje: unknown, campos?: Record<string, unknown>): void;
  /** Algo que la coordinación debe mirar: la línea empieza por «ALERTA». */
  alerta(mensaje: unknown, campos?: Record<string, unknown>): void;
  /** Compatibilidad con `vigilarConexiones` y código que espera la forma de `console`. */
  warn(mensaje: string): void;
}

export function registro(origen: string): Registro {
  return {
    info: (m, c) => escribir('info', origen, m, c),
    aviso: (m, c) => escribir('aviso', origen, m, c),
    error: (m, c) => escribir('error', origen, m, c),
    alerta: (m, c) => escribir('alerta', origen, `ALERTA ${limpiarTexto(m)}`, c),
    warn: (m) => escribir('aviso', origen, m),
  };
}

/** Primeras líneas de la pila, limpias, para los errores no controlados. */
function pilaCorta(pila: unknown): string | undefined {
  if (typeof pila !== 'string') return undefined;
  return limpiarTexto(
    pila
      .split('\n')
      .slice(0, 6)
      .map((l) => l.trim())
      .join(' | '),
  );
}

/**
 * Registro de Nest (errores no controlados del `ExceptionsHandler`, avisos de los servicios con
 * `new Logger(…)`) por la misma vía limpia. El contexto de Nest va como `origen`.
 */
export class RegistroNest implements LoggerService {
  constructor(private readonly origenBase: string) {}

  private partes(parametros: unknown[]): { origen: string; pila?: string } {
    const resto = [...parametros];
    const origen = typeof resto[resto.length - 1] === 'string' ? String(resto.pop()) : this.origenBase;
    const pila = pilaCorta(resto.find((p) => typeof p === 'string' && p.includes('\n    at ')));
    return { origen, pila };
  }

  log(mensaje: unknown, ...parametros: unknown[]): void {
    const { origen } = this.partes(parametros);
    escribir('info', origen, mensaje);
  }

  warn(mensaje: unknown, ...parametros: unknown[]): void {
    const { origen } = this.partes(parametros);
    escribir('aviso', origen, mensaje);
  }

  error(mensaje: unknown, ...parametros: unknown[]): void {
    const { origen, pila } = this.partes(parametros);
    const pilaError = mensaje instanceof Error ? pilaCorta(mensaje.stack) : undefined;
    escribir('error', origen, mensaje, { pila: pila ?? pilaError });
  }

  debug(): void {
    /* sin depuración en el registro del VPS */
  }

  verbose(): void {
    /* ídem */
  }
}
