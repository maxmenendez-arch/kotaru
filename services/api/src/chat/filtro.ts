/**
 * Filtro anti-contacto del chat (F1-27, D-49). Detecta teléfonos, emails y frases de contacto externo
 * en español e inglés, también con las evasiones comunes (espacios, puntos o guiones entre cifras,
 * letras por números, cifras escritas con palabras, «arroba» y «punto», letras sueltas), y devuelve los
 * tramos que hay que ocultar. No sanciona: solo oculta y deja registro.
 */

export type TipoContacto = 'telefono' | 'email' | 'frase';

export interface Deteccion {
  tipos: TipoContacto[];
  /** Tramos [inicio, fin) del texto original que se ocultan. */
  tramos: Array<[number, number]>;
}

/** Lo que ve la otra persona en lugar de cada tramo oculto. */
export const MARCA_OCULTO = '[•••]';

/** Cifras mínimas de una secuencia para tomarla por teléfono (Cuba: 8; con +53, 10). */
export const CIFRAS_TELEFONO = 8;

const PALABRAS_NUMERO: Record<string, string> = {
  cero: '0',
  uno: '1',
  una: '1',
  dos: '2',
  tres: '3',
  cuatro: '4',
  cinco: '5',
  seis: '6',
  siete: '7',
  ocho: '8',
  nueve: '9',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

/** Letras que se usan en lugar de cifras cuando van pegadas a cifras («5355O1234», «53SS»). */
const LETRA_CIFRA: Record<string, string> = {
  o: '0',
  l: '1',
  i: '1',
  z: '2',
  e: '3',
  a: '4',
  s: '5',
  g: '6',
  t: '7',
  b: '8',
  q: '9',
};

/** Separadores que pueden ir entre cifras de un teléfono (no «/» ni «:», que son fechas, horas y tensiones). */
const SEPARADOR = /^[\s.\-_()+*~·|,]+$/u;

/** Fechas que no son teléfonos («11-12-2026», «2026-12-11», «11.12.2026»). */
const FECHA = /^(?:\d{1,2}[-.]\d{1,2}[-.]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})$/;

/** Minúsculas sin tildes, carácter a carácter (misma longitud que el original). */
export function normalizar(texto: string): string {
  let r = '';
  for (const c of texto) {
    const base = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    r += base.length === c.length ? base : c.toLowerCase().slice(0, c.length).padEnd(c.length, ' ');
  }
  return r;
}

interface Token {
  ini: number;
  fin: number;
  texto: string;
  tipo: 'numero' | 'palabra' | 'otro';
}

function tokens(texto: string): Token[] {
  const r: Token[] = [];
  for (const m of texto.matchAll(/\p{L}+|\p{N}+|[^\p{L}\p{N}]+/gu)) {
    const t = m[0];
    const tipo = /^\p{N}/u.test(t) ? 'numero' : /^\p{L}/u.test(t) ? 'palabra' : 'otro';
    r.push({ ini: m.index, fin: m.index + t.length, texto: t, tipo });
  }
  return r;
}

/** Cifras que representa un token (o null si no es parte de un número). */
function cifrasDe(t: Token, previo: Token | undefined, siguiente: Token | undefined): string | null {
  if (t.tipo === 'numero') return t.texto.replace(/[^0-9]/g, '') || null;
  if (t.tipo !== 'palabra') return null;
  const n = normalizar(t.texto);
  if (PALABRAS_NUMERO[n]) return PALABRAS_NUMERO[n];
  const pegado = previo?.tipo === 'numero' || siguiente?.tipo === 'numero';
  if (pegado && n.length <= 4 && [...n].every((c) => LETRA_CIFRA[c])) {
    return [...n].map((c) => LETRA_CIFRA[c]).join('');
  }
  return null;
}

/** Teléfonos: secuencias de 8 o más cifras con separadores, palabras-número o letras por números. */
export function detectarTelefonos(texto: string): Array<[number, number]> {
  const ts = tokens(texto);
  const tramos: Array<[number, number]> = [];
  let ini = -1;
  let fin = -1;
  let cifras = '';
  const cerrar = () => {
    if (cifras.length >= CIFRAS_TELEFONO && !FECHA.test(texto.slice(ini, fin))) tramos.push([ini, fin]);
    ini = -1;
    cifras = '';
  };
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const c = cifrasDe(t, ts[i - 1], ts[i + 1]);
    // Letra suelta entre cifras («5 o 5», «5 l 2»): cuenta como cifra solo si hay cifras a los dos lados.
    const n = t.tipo === 'palabra' ? normalizar(t.texto) : '';
    const suelta =
      c === null &&
      n.length >= 1 &&
      n.length <= 2 &&
      [...n].every((x) => LETRA_CIFRA[x]) &&
      ini >= 0 &&
      ts[i + 2] !== undefined &&
      cifrasDe(ts[i + 2]!, ts[i + 1], ts[i + 3]) !== null;
    if (c !== null || suelta) {
      if (ini < 0) ini = t.ini;
      fin = t.fin;
      cifras += c ?? [...n].map((x) => LETRA_CIFRA[x]).join('');
    } else if (ini >= 0 && t.tipo === 'otro' && SEPARADOR.test(t.texto) && t.texto.length <= 4) {
      continue;
    } else if (ini >= 0) {
      cerrar();
    }
  }
  if (ini >= 0) cerrar();
  return tramos;
}

const ARROBA = String.raw`(?:@|＠|\(\s*at\s*\)|\[\s*at\s*\]|\{\s*at\s*\}|\s+arroba\s+|\s+at\s+)`;
const PUNTO = String.raw`(?:\.|\s*\(\s*(?:dot|punto)\s*\)\s*|\s*\[\s*(?:dot|punto)\s*\]\s*|\s+punto\s+|\s+dot\s+)`;
const EMAIL = new RegExp(
  String.raw`[\p{L}\p{N}._%+\-]+\s*${ARROBA}\s*[\p{L}\p{N}\-]+(?:${PUNTO}[\p{L}\p{N}\-]+)*${PUNTO}\p{L}{2,6}\b`,
  'giu',
);

/** Emails, también «nombre arroba dominio punto cu» y «nombre (at) dominio (dot) com». */
export function detectarEmails(texto: string): Array<[number, number]> {
  return [...texto.matchAll(EMAIL)].map((m) => [m.index, m.index + m[0].length] as [number, number]);
}

/** Cifras por letras en las frases («t3legram», «wh4tsapp»). Misma longitud. */
function desLeet(n: string): string {
  const mapa: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };
  return n.replace(/[0134578@$]/g, (c, i: number) =>
    /\p{L}/u.test(n[i - 1] ?? '') || /\p{L}/u.test(n[i + 1] ?? '') ? (mapa[c] ?? c) : c,
  );
}

/** Nombres largos que se buscan aunque vayan con letras separadas («w h a t s a p p», «t.e.l.e.g.r.a.m»). */
const APPS_LARGAS = ['whatsapp', 'telegram', 'instagram', 'facebook', 'messenger', 'snapchat', 'hotmail', 'gmail'];
const espaciada = (p: string) => [...p].join(String.raw`[\s.\-_*·]{0,2}`);

const FRASES = [
  // Aplicaciones y servicios de mensajería o correo.
  String.raw`\b(?:whats?\s?app?|wh?atsapp?|wa?ss?app?|guass?app?|wsp|wpp|wasa|imo|todus|signal|viber|botim|zangi|skype|snapchat|tiktok|messenger|facebook|fb|instagram|insta|telegram|gmail|hotmail|yahoo|outlook|nauta|icloud|protonmail)\b`,
  String.raw`\b(?:wa|t)\s*\.\s*me\b`,
  ...APPS_LARGAS.map((a) => String.raw`\b${espaciada(a)}\b`),
  // Español.
  String.raw`\b(?:mi|tu)\s+(?:numero|telefono|telf?|celular|cel|movil|whatsapp|correo|email|e-mail|mail|contacto)\b`,
  String.raw`\b(?:llamame|llamarme|llameme|escribeme|escribirme|escribame|contactame|contactarme|contacteme|textea(?:me)?)\s+(?:al|a\s+mi|por|en|directamente|directo)\b`,
  String.raw`\b(?:agregame|anademe|buscame|sigueme)\b`,
  String.raw`\bpor\s+fuera\b`,
  String.raw`\bfuera\s+de\s+(?:la|esta)\s+(?:app|aplicacion|plataforma)\b`,
  String.raw`\bsin\s+(?:la\s+)?(?:app|aplicacion|plataforma|comision|intermediarios?)\b`,
  String.raw`\b(?:trato|arreglo|pago|pagame|pagarme|cobro|cobrarte|cobrarle)\s+(?:directo|directamente)\b`,
  String.raw`\bdirectamente\s+(?:conmigo|contigo|con\s+(?:usted|ustedes))\b`,
  String.raw`\b(?:pasame|pasarme|dame|deme|darme|mandame)\s+(?:tu|su|el)\s+(?:numero|telefono|celular|movil|correo|email|contacto)\b`,
  // Inglés.
  String.raw`\b(?:my|your)\s+(?:number|phone|cell|mobile|email|e-mail|whatsapp|contact)\b`,
  String.raw`\b(?:call|text|email|reach|contact|message)\s+me\s+(?:at|on|directly|outside)\b`,
  String.raw`\b(?:text|email|dm)\s+me\b`,
  String.raw`\badd\s+me\s+(?:on|at)\b`,
  String.raw`\b(?:outside|off)\s+(?:of\s+)?(?:the|this)\s+(?:app|platform)\b`,
  String.raw`\boff[\s-]+(?:app|platform)\b`,
  String.raw`\bwithout\s+the\s+(?:app|platform)\b`,
  String.raw`\b(?:pay|deal|book)\s+(?:me\s+)?directly\b`,
  String.raw`\bno\s+(?:fees?|commission)\b`,
].map((p) => new RegExp(p, 'giu'));

/** Frases de contacto externo (es/en), sobre el texto sin tildes y con las cifras por letras devueltas. */
export function detectarFrases(texto: string): Array<[number, number]> {
  const n = desLeet(normalizar(texto));
  const r: Array<[number, number]> = [];
  for (const re of FRASES) for (const m of n.matchAll(re)) r.push([m.index, m.index + m[0].length]);
  return r;
}

function unir(tramos: Array<[number, number]>): Array<[number, number]> {
  const ordenados = [...tramos].sort((a, b) => a[0] - b[0]);
  const r: Array<[number, number]> = [];
  for (const t of ordenados) {
    const ultimo = r[r.length - 1];
    if (ultimo && t[0] <= ultimo[1]) ultimo[1] = Math.max(ultimo[1], t[1]);
    else r.push([t[0], t[1]]);
  }
  return r;
}

export function detectarContacto(texto: string): Deteccion {
  const telefono = detectarTelefonos(texto);
  const email = detectarEmails(texto);
  const frase = detectarFrases(texto);
  const tipos: TipoContacto[] = [];
  if (telefono.length) tipos.push('telefono');
  if (email.length) tipos.push('email');
  if (frase.length) tipos.push('frase');
  return { tipos, tramos: unir([...telefono, ...email, ...frase]) };
}

/** Texto con los tramos detectados sustituidos por la marca. */
export function ocultarContacto(texto: string): { texto: string; tipos: TipoContacto[] } {
  const d = detectarContacto(texto);
  let r = '';
  let pos = 0;
  for (const [ini, fin] of d.tramos) {
    r += texto.slice(pos, ini) + MARCA_OCULTO;
    pos = fin;
  }
  return { texto: r + texto.slice(pos), tipos: d.tipos };
}

/** Aviso a quien escribe cuando se ocultó algo. */
export const AVISO_OCULTO = {
  es: 'Por tu seguridad, ocultamos teléfonos, correos y formas de contacto fuera de enfermera24. Usa el chat y la llamada de la app. El intento queda registrado.',
  en: 'For your safety, we hid phone numbers, emails and ways to contact outside enfermera24. Use the in-app chat and call. The attempt has been recorded.',
} as const;
