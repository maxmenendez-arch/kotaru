#!/usr/bin/env node
/**
 * Cola de trabajos de las pasadas nocturnas (docs/nocturno/cola.json) y su bloqueo.
 *
 *   node scripts/cola.mjs estado
 *   node scripts/cola.mjs vigente            → sale con 4 si ya no queda nada por hacer
 *   node scripts/cola.mjs tomar-bloqueo ID   → sale con 3 si otra pasada sigue (bloqueo < 55 min); con el mismo ID lo renueva
 *   node scripts/cola.mjs siguiente          → muestra el próximo trabajo (sale con 5 si todo lo que queda espera algo);
 *                                              primero los de docs/nocturno/prioridad.json que estén listos
 *   node scripts/cola.mjs tomar F1-01
 *   node scripts/cola.mjs cerrar F1-01 hecho|parcial|bloqueado "nota"
 *   node scripts/cola.mjs soltar-bloqueo
 *
 * El bloqueo vive en git (docs/nocturno/bloqueo.json): tras tomarlo, haz commit y push enseguida.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'nocturno');
const rutaCola = join(dir, 'cola.json');
const rutaBloqueo = join(dir, 'bloqueo.json');
const leer = (r) => JSON.parse(readFileSync(r, 'utf8'));
const escribir = (r, d) => writeFileSync(r, JSON.stringify(d, null, 2) + '\n');
const ahora = () => new Date().toISOString();
const MINUTOS_BLOQUEO = 55;

const [orden, ...args] = process.argv.slice(2);
const cola = leer(rutaCola);
const porId = new Map(cola.trabajos.map((t) => [t.id, t]));
const abiertos = (t) => ['pendiente', 'parcial', 'en_curso'].includes(t.estado);
const listo = (t) => t.depende.every((d) => porId.get(d)?.estado === 'hecho');

function exigir(id) {
  const t = porId.get(id);
  if (!t) {
    console.error(`No existe el trabajo ${id}`);
    process.exit(2);
  }
  return t;
}

switch (orden) {
  case 'estado': {
    const cuenta = {};
    for (const t of cola.trabajos) cuenta[t.estado] = (cuenta[t.estado] ?? 0) + 1;
    console.log(
      `Trabajos: ${cola.trabajos.length} · ${Object.entries(cuenta)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ')}`,
    );
    for (const t of cola.trabajos) {
      const espera =
        abiertos(t) && !listo(t)
          ? ` (espera ${t.depende.filter((d) => porId.get(d)?.estado !== 'hecho').join(', ')})`
          : '';
      const max = t.requiere_max && t.estado !== 'hecho' ? ' [necesita a Max]' : '';
      console.log(`${t.id.padEnd(6)} ${t.estado.padEnd(10)} ${t.titulo}${espera}${max}`);
    }
    break;
  }
  case 'vigente':
    process.exit(cola.trabajos.some(abiertos) ? 0 : 4);
    break;
  case 'siguiente': {
    // docs/nocturno/prioridad.json (si existe): trabajos que Max quiere antes, en ese orden.
    const rutaPrioridad = join(dir, 'prioridad.json');
    const prioridad = existsSync(rutaPrioridad) ? (leer(rutaPrioridad).orden ?? []) : [];
    const disponible = (t) => (t.estado === 'parcial' || t.estado === 'pendiente') && listo(t);
    const candidatos = [
      ...cola.trabajos.filter((t) => t.estado === 'en_curso'),
      ...prioridad.map((id) => porId.get(id)).filter((t) => t && disponible(t)),
      ...cola.trabajos.filter((t) => t.estado === 'parcial' && listo(t)),
      ...cola.trabajos.filter((t) => t.estado === 'pendiente' && listo(t)),
    ];
    if (!candidatos.length) {
      console.log('No hay trabajo disponible: lo que queda espera dependencias o está bloqueado.');
      process.exit(5);
    }
    console.log(JSON.stringify(candidatos[0], null, 2));
    break;
  }
  case 'tomar': {
    const t = exigir(args[0]);
    t.estado = 'en_curso';
    t.intentos += 1;
    t.actualizado = ahora();
    escribir(rutaCola, cola);
    console.log(`Tomado ${t.id}: ${t.titulo}`);
    break;
  }
  case 'cerrar': {
    const [id, estado, nota = ''] = args;
    const t = exigir(id);
    if (!['hecho', 'parcial', 'bloqueado', 'pendiente'].includes(estado)) {
      console.error('Estado inválido: hecho, parcial, bloqueado o pendiente');
      process.exit(2);
    }
    t.estado = estado;
    t.nota = nota;
    t.actualizado = ahora();
    escribir(rutaCola, cola);
    console.log(`Cerrado ${t.id} como ${estado}`);
    break;
  }
  case 'tomar-bloqueo': {
    const b = leer(rutaBloqueo);
    const propio = b.sesion && args[0] && b.sesion === args[0];
    if (!propio && b.estado === 'ocupado' && b.desde && Date.now() - Date.parse(b.desde) < MINUTOS_BLOQUEO * 60_000) {
      console.log(`Ocupado por ${b.sesion ?? '?'} desde ${b.desde}`);
      process.exit(3);
    }
    escribir(rutaBloqueo, { estado: 'ocupado', desde: ahora(), sesion: args[0] ?? null });
    console.log('Bloqueo tomado');
    break;
  }
  case 'soltar-bloqueo':
    escribir(rutaBloqueo, { estado: 'libre', desde: ahora(), sesion: null });
    console.log('Bloqueo suelto');
    break;
  default:
    console.error('Órdenes: estado, vigente, siguiente, tomar, cerrar, tomar-bloqueo, soltar-bloqueo');
    process.exit(2);
}
