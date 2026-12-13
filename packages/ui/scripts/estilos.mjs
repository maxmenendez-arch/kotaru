// Genera dist/estilos.css: variables desde los tokens (dist/index.js) + hoja de componentes.
import { cp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const { cssDeTokens } = await import(pathToFileURL(join(raiz, 'dist', 'index.js')).href);
const componentes = await readFile(join(raiz, 'src', 'componentes.css'), 'utf8');
await writeFile(
  join(raiz, 'dist', 'estilos.css'),
  `/* Generado por scripts/estilos.mjs: no editar. */\n${cssDeTokens()}\n${componentes}`,
);
// Las fuentes (woff2, SIL OFL) van junto a la hoja: la hoja las pide con url(./fuentes/…).
await cp(join(raiz, 'fuentes'), join(raiz, 'dist', 'fuentes'), { recursive: true });
console.log('estilos.css generado');
