// Comprueba deploy/docker-compose.yml sin Docker (D-74): cabe en el límite de Hostinger
// y ningún contenedor de larga vida corre como root ni con capacidades de más.
// Uso: node scripts/comprobar-compose.mjs [ruta]. Sale con 1 y la lista de problemas si algo falla.
import { readFileSync } from 'node:fs';

const LIMITE_HOSTINGER = 8192;
// db: la imagen de Postgres arranca como root solo para bajar a postgres (uid 999).
const SIN_USER_PERMITIDO = new Set(['db']);
// Servicios de una vez: root, pero sin red.
const DE_UNA_VEZ = new Set(['secretos', 'permisos']);

export function comprobarCompose(texto) {
  const problemas = [];
  if (texto.length >= LIMITE_HOSTINGER) problemas.push(`ocupa ${texto.length} caracteres (límite ${LIMITE_HOSTINGER})`);
  const anclaSin = /\nx-sin: &sin\n {2}cap_drop: \[ALL\]\n {2}security_opt: \["no-new-privileges:true"\]\n/.test(texto);
  const servicios = bloques(texto);
  if (servicios.size === 0) problemas.push('no encuentro la sección services');
  for (const [nombre, bloque] of servicios) {
    const sinCapacidades = /\n {4}cap_drop: \[ALL\]/.test(bloque) || (anclaSin && /\n {4}<<: \*sin\b/.test(bloque));
    if (DE_UNA_VEZ.has(nombre)) {
      if (!/\n {4}network_mode: none/.test(bloque)) problemas.push(`${nombre}: un servicio de una vez va sin red`);
      if (!/\n {4}restart: "no"/.test(bloque)) problemas.push(`${nombre}: un servicio de una vez no se reinicia`);
      if (!sinCapacidades) problemas.push(`${nombre}: falta cap_drop: [ALL]`);
      continue;
    }
    if (SIN_USER_PERMITIDO.has(nombre)) continue;
    const usuario = /\n {4}user: "?([^"\n]+)"?/.exec(bloque)?.[1]?.trim();
    if (!usuario) problemas.push(`${nombre}: falta user (corre como root)`);
    else if (/^(root|0)(:|$)/.test(usuario)) problemas.push(`${nombre}: user es root`);
    if (!sinCapacidades) problemas.push(`${nombre}: falta cap_drop: [ALL]`);
    const extra = /\n {4}cap_add: \[([^\]]*)\]/.exec(bloque)?.[1];
    if (extra && extra.split(',').some((c) => c.trim() !== 'NET_BIND_SERVICE'))
      problemas.push(`${nombre}: cap_add solo admite NET_BIND_SERVICE`);
  }
  return problemas;
}

function bloques(texto) {
  const salida = new Map();
  const inicio = texto.indexOf('\nservices:\n');
  if (inicio < 0) return salida;
  const resto = texto.slice(inicio + '\nservices:\n'.length);
  const fin = resto.search(/\n[^\s#]/);
  const seccion = fin < 0 ? resto : resto.slice(0, fin + 1);
  const partes = seccion.split(/\n(?= {2}[A-Za-z0-9_-]+:\n)/);
  for (const parte of partes) {
    const m = /^\s*([A-Za-z0-9_-]+):\n/.exec(parte);
    if (m) salida.set(m[1], '\n' + parte.slice(m[0].length - 1));
  }
  return salida;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ruta = process.argv[2] ?? new URL('../deploy/docker-compose.yml', import.meta.url).pathname;
  const problemas = comprobarCompose(readFileSync(ruta, 'utf8'));
  if (problemas.length > 0) {
    console.error('compose: ' + problemas.join('; '));
    process.exit(1);
  }
  console.log('compose: sin root y dentro del límite');
}
