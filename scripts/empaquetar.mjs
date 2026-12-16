#!/usr/bin/env node
/**
 * Construye el paquete de despliegue de enfermera24.
 *
 *   node scripts/empaquetar.mjs [--sin-build]
 *
 * Salida en paquete-salida/: paquete.tgz, version.txt ("<versión> <sha256 del tgz>") y
 * resumen.json. No lleva secretos: los genera el propio VPS (ver docs/DESPLIEGUE.md).
 * El contenedor comprueba el sha256 antes de instalar, así una copia vieja de la caché de
 * GitHub nunca se instala a medias.
 *
 * Dentro: VERSION, api/{main.js, worker.js, copias.js, semillas.js, package.json, package-lock.json, migraciones/},
 * web/, panel/, prestador/ (app del prestador en la web, D-117), deploy/{Caddyfile, arranque.sh}.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const salida = join(raiz, 'paquete-salida');
const trabajo = join(salida, 'contenido');
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: raiz, stdio: 'inherit', ...opts });

if (!process.argv.includes('--sin-build')) sh('pnpm', ['build']);

const sha = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: raiz }).toString().trim();
const sucio = execFileSync('git', ['status', '--porcelain'], { cwd: raiz }).toString().trim() !== '';
const marca = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13); // AAAAMMDDTHHMM
const version = `${marca.replace('T', '-')}-${sha}${sucio ? '-sucio' : ''}`;

rmSync(salida, { recursive: true, force: true });
mkdirSync(join(trabajo, 'api'), { recursive: true });

// 1. API y worker: un solo archivo cada uno; el código de @e24/* va dentro y las
//    dependencias de npm quedan fuera y se instalan en el VPS con npm ci.
const apiDir = join(raiz, 'services/api');
const apiPkg = JSON.parse(readFileSync(join(apiDir, 'package.json'), 'utf8'));
const externas = Object.keys(apiPkg.dependencies).filter((d) => !d.startsWith('@e24/'));
await build({
  entryPoints: {
    main: join(apiDir, 'dist/main.js'),
    worker: join(apiDir, 'dist/worker.js'),
    copias: join(apiDir, 'dist/copias/cli.js'),
    semillas: join(apiDir, 'dist/semillas/cli.js'),
  },
  outdir: join(trabajo, 'api'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: externas.flatMap((d) => [d, `${d}/*`]),
  logLevel: 'warning',
});
cpSync(join(apiDir, 'migraciones'), join(trabajo, 'api/migraciones'), { recursive: true });

const requerir = createRequire(join(apiDir, 'package.json'));
const versionDe = (dep) => {
  let dir = dirname(requerir.resolve(dep));
  while (
    !existsSync(join(dir, 'package.json')) ||
    JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== dep
  ) {
    const arriba = dirname(dir);
    if (arriba === dir) throw new Error(`No encuentro la versión de ${dep}`);
    dir = arriba;
  }
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
};
const runtimePkg = {
  name: 'e24-api-desplegada',
  private: true,
  version: '0.0.0',
  dependencies: Object.fromEntries(externas.map((d) => [d, versionDe(d)])),
};
writeFileSync(join(trabajo, 'api/package.json'), JSON.stringify(runtimePkg, null, 2) + '\n');
sh('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], {
  cwd: join(trabajo, 'api'),
});

// 2. Estáticos y despliegue.
cpSync(join(raiz, 'apps/web/dist'), join(trabajo, 'web'), { recursive: true });
cpSync(join(raiz, 'apps/admin/dist'), join(trabajo, 'panel'), { recursive: true });
// App del prestador en la web (enfermera24.com/prestador, D-117): exportación estática de Expo.
const distPrestador = join(salida, 'prestador-web');
rmSync(distPrestador, { recursive: true, force: true });
sh('npx', ['expo', 'export', '--platform', 'web', '--output-dir', distPrestador], {
  cwd: join(raiz, 'apps/mobile-prestador'),
  env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' },
});
const indicePrestador = join(distPrestador, 'index.html');
writeFileSync(indicePrestador, readFileSync(indicePrestador, 'utf8').replace('<html lang="en">', '<html lang="es">'));
cpSync(distPrestador, join(trabajo, 'prestador'), { recursive: true });
rmSync(distPrestador, { recursive: true, force: true });
mkdirSync(join(trabajo, 'deploy'));
for (const f of ['Caddyfile', 'arranque.sh']) cpSync(join(raiz, 'deploy', f), join(trabajo, 'deploy', f));
writeFileSync(join(trabajo, 'VERSION'), version + '\n');
writeFileSync(join(trabajo, 'api/VERSION'), version + '\n');

// 3. Comprimir y anotar la huella.
const paquete = execFileSync('tar', ['-czf', '-', '--owner=0', '--group=0', '-C', trabajo, '.'], {
  maxBuffer: 1 << 30,
});
const huella = createHash('sha256').update(paquete).digest('hex');
writeFileSync(join(salida, 'paquete.tgz'), paquete);
writeFileSync(join(salida, 'version.txt'), `${version} ${huella}\n`);
const resumen = {
  version,
  commit: sha,
  sucio,
  bytes: paquete.length,
  sha256: huella,
  dependencias: runtimePkg.dependencies,
};
writeFileSync(join(salida, 'resumen.json'), JSON.stringify(resumen, null, 2) + '\n');
rmSync(trabajo, { recursive: true, force: true });
console.log(
  `paquete ${version}: ${(paquete.length / 1024).toFixed(0)} KB${sucio ? ' (OJO: árbol con cambios sin commit)' : ''}`,
);
