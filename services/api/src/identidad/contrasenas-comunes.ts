/**
 * Contraseñas demasiado comunes (F1-39, ASVS 2.1.7, hallazgo A-03; D-75). Sin consultas
 * externas (Have I Been Pwned no: privacidad y conectividad desde Cuba): una lista local de
 * palabras base que más aparecen en las filtraciones, en español y en inglés y propias de
 * Cuba y del servicio, más las formas que se repiten en las contraseñas largas filtradas:
 * la base con cifras o signos delante o detrás, letras cambiadas por cifras (`p4ssw0rd`),
 * la base repetida, secuencias del teclado, del abecedario o de cifras y repeticiones cortas.
 */
export const BASES_COMUNES: readonly string[] = [
  // Inglés (las más frecuentes de las listas públicas de filtraciones).
  'password',
  'passw0rd',
  'pass',
  'qwerty',
  'iloveyou',
  'letmein',
  'welcome',
  'admin',
  'administrator',
  'monkey',
  'dragon',
  'football',
  'baseball',
  'princess',
  'sunshine',
  'superman',
  'batman',
  'master',
  'shadow',
  'trustno',
  'changeme',
  'secret',
  'login',
  'user',
  'root',
  'test',
  'hello',
  'freedom',
  'whatever',
  'starwars',
  'pokemon',
  'computer',
  'internet',
  'love',
  'lovely',
  'iloveu',
  'michael',
  'jennifer',
  'jordan',
  'charlie',
  'jesus',
  'god',
  // Español.
  'contrasena',
  'clave',
  'secreto',
  'usuario',
  'administrador',
  'bienvenido',
  'bienvenida',
  'cambiar',
  'cambiame',
  'prueba',
  'hola',
  'holahola',
  'teamo',
  'tequiero',
  'amor',
  'amorcito',
  'miamor',
  'corazon',
  'micorazon',
  'princesa',
  'familia',
  'mama',
  'papa',
  'mamita',
  'papito',
  'dios',
  'diosesamor',
  'diostebendiga',
  'jesucristo',
  'futbol',
  'beisbol',
  'pelota',
  'estrella',
  'mariposa',
  'angel',
  'angelito',
  'libertad',
  'salud',
  'trabajo',
  'computadora',
  'pepe',
  'maria',
  'jose',
  'juan',
  'carlos',
  'yuniel',
  'yanet',
  'yamile',
  'yusimi',
  // Cuba y el propio servicio.
  'cuba',
  'cubano',
  'cubana',
  'cubalibre',
  'habana',
  'lahabana',
  'havana',
  'santiago',
  'matanzas',
  'varadero',
  'industriales',
  'enfermera',
  'enfermero',
  'enfermeria',
  'enfermera24',
  'cuidadora',
  'cuidador',
  'paciente',
  'hospital',
  'medico',
  'doctor',
  'doctora',
];

const SECUENCIAS = [
  'abcdefghijklmnopqrstuvwxyz',
  '0123456789',
  'qwertyuiopasdfghjklzxcvbnm',
  'qwertyuiop',
  'asdfghjkln',
  'asdfghjkl',
  'zxcvbnm',
  '1qaz2wsx3edc4rfv5tgb6yhn',
  'qazwsxedcrfvtgbyhnujm',
  '1q2w3e4r5t6y7u8i9o0p',
];

const CAMBIOS: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};
const BASES = new Set(BASES_COMUNES);

/** Minúsculas y sin tildes (la ñ queda como n, igual que la mayoría de las listas). */
function normalizar(c: string): string {
  return c.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

/** ¿Es toda ella una repetición de un trozo de 1 a 4 caracteres (`121212…`, `abcabc…`)? */
function repeticionCorta(c: string): boolean {
  return /^(.{1,4})\1+$/su.test(c);
}

/** ¿Es un tramo seguido (o al revés) de una secuencia del teclado, del abecedario o de cifras, con vuelta? */
function esSecuencia(c: string): boolean {
  if (c.length < 4) return false;
  return SECUENCIAS.some((s) => {
    const doble = s + s + s;
    return doble.includes(c) || doble.includes([...c].reverse().join(''));
  });
}

/** ¿Es una base común, repetida o pegada a otra base (`teamoteamo`, `holacuba`)? */
function esBase(nucleo: string): boolean {
  if (nucleo.length < 3) return false;
  if (BASES.has(nucleo) || esSecuencia(nucleo) || repeticionCorta(nucleo)) return true;
  for (let i = 3; i <= nucleo.length - 3; i++) {
    const a = nucleo.slice(0, i);
    const b = nucleo.slice(i);
    if ((BASES.has(a) || esSecuencia(a)) && (BASES.has(b) || esSecuencia(b) || b === a)) return true;
  }
  return false;
}

const sinExtremos = (c: string) => c.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
const deshacerCambios = (c: string) => c.replace(/[013457@$]/g, (x) => CAMBIOS[x] ?? x);

/**
 * Verdadero si la contraseña es una de las formas comunes: secuencia o repetición, o una base
 * común (también con cifras cambiadas por letras) con solo cifras, signos o espacios alrededor.
 * Solo cifras al azar no cuenta como común (sí `123456789012` o `121212121212`).
 */
export function esContrasenaComun(contrasena: string): boolean {
  const compacta = normalizar(contrasena).replace(/[\s._-]+/g, '');
  if (repeticionCorta(compacta) || esSecuencia(compacta)) return true;
  // «Password1234!» → «password»; «P4ssw0rd2026» → «p4ssw0rd» → «password»; «@dmin2026!» → «admin».
  const nucleo = sinExtremos(compacta);
  // Para los cambios por cifras se quitan antes los extremos que no pueden ser letras cambiadas.
  const conCambios = compacta.replace(/[^\p{L}]+$/u, '').replace(/^[^\p{L}013457@$]+/u, '');
  return [nucleo, deshacerCambios(nucleo), sinExtremos(deshacerCambios(conCambios))].some(esBase);
}
