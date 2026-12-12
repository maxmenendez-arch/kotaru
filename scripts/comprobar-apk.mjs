#!/usr/bin/env node
/**
 * Comprueba un APK de la app del prestador antes de subirlo a Apklis o a la descarga directa (F1-37).
 *
 *   node scripts/comprobar-apk.mjs ruta/al/app.apk
 *
 * Criterio de la fase 1: menos de 30 MB (30 000 000 bytes, el MB decimal que muestran Apklis y Android).
 * Comprueba también que el archivo es un ZIP (un APK lo es) y lista las arquitecturas nativas que trae
 * (lib/<abi>/), que deben ser solo arm64-v8a y armeabi-v7a (D-66).
 * Sale con 0 si cumple, 1 si no cumple y 2 si no se puede leer.
 */
import { openSync, readSync, closeSync, statSync } from 'node:fs';

export const LIMITE_APK_BYTES = 30_000_000;
export const ABIS_PERMITIDAS = ['arm64-v8a', 'armeabi-v7a'];

/** Nombres de las entradas del directorio central de un ZIP (sin descomprimir nada). */
export function entradasZip(ruta) {
  const tamano = statSync(ruta).size;
  const fd = openSync(ruta, 'r');
  try {
    const cola = Math.min(tamano, 65_557);
    const fin = Buffer.alloc(cola);
    readSync(fd, fin, 0, cola, tamano - cola);
    const pos = fin.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (pos < 0) throw new Error('no es un ZIP (falta el fin del directorio central)');
    const total = fin.readUInt16LE(pos + 10);
    const largo = fin.readUInt32LE(pos + 12);
    const inicio = fin.readUInt32LE(pos + 16);
    const dir = Buffer.alloc(largo);
    readSync(fd, dir, 0, largo, inicio);
    const nombres = [];
    let i = 0;
    for (let n = 0; n < total; n++) {
      if (dir.readUInt32LE(i) !== 0x02014b50) throw new Error('directorio central dañado');
      const lNombre = dir.readUInt16LE(i + 28);
      const lExtra = dir.readUInt16LE(i + 30);
      const lComentario = dir.readUInt16LE(i + 32);
      nombres.push(dir.toString('utf8', i + 46, i + 46 + lNombre));
      i += 46 + lNombre + lExtra + lComentario;
    }
    return nombres;
  } finally {
    closeSync(fd);
  }
}

/** Arquitecturas nativas presentes (carpetas lib/<abi>/ del APK). */
export function abisDe(nombres) {
  const abis = new Set();
  for (const n of nombres) {
    const m = /^lib\/([^/]+)\//.exec(n);
    if (m) abis.add(m[1]);
  }
  return [...abis].sort();
}

/** Lista de problemas (vacía si el APK cumple). */
export function problemasApk({ bytes, nombres }) {
  const problemas = [];
  if (bytes >= LIMITE_APK_BYTES) {
    problemas.push(`pesa ${(bytes / 1e6).toFixed(1)} MB: el límite es menos de ${LIMITE_APK_BYTES / 1e6} MB`);
  }
  if (!nombres.includes('AndroidManifest.xml')) problemas.push('no trae AndroidManifest.xml: no parece un APK');
  if (!nombres.some((n) => /^classes\d*\.dex$/.test(n))) problemas.push('no trae classes.dex: no parece un APK');
  const sobran = abisDe(nombres).filter((a) => !ABIS_PERMITIDAS.includes(a));
  if (sobran.length) problemas.push(`trae arquitecturas que no hacen falta: ${sobran.join(', ')}`);
  return problemas;
}

const esPrincipal = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (esPrincipal) {
  const ruta = process.argv[2];
  if (!ruta) {
    console.error('Uso: node scripts/comprobar-apk.mjs ruta/al/app.apk');
    process.exit(2);
  }
  let bytes;
  let nombres;
  try {
    bytes = statSync(ruta).size;
    nombres = entradasZip(ruta);
  } catch (e) {
    console.error(`No se pudo leer ${ruta}: ${e.message}`);
    process.exit(2);
  }
  const problemas = problemasApk({ bytes, nombres });
  console.log(`${ruta}: ${(bytes / 1e6).toFixed(1)} MB; arquitecturas: ${abisDe(nombres).join(', ') || 'ninguna'}`);
  if (problemas.length) {
    for (const p of problemas) console.error(`✗ ${p}`);
    process.exit(1);
  }
  console.log('✓ cumple: menos de 30 MB y solo arm64-v8a y armeabi-v7a');
}
