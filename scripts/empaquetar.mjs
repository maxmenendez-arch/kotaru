#!/usr/bin/env node
/**
 * Construye el paquete de despliegue de enfermera24 y lo cifra con AES-256-GCM.
 *
 *   E24_PAQUETE_CLAVE=<hex de 64> node scripts/empaquetar.mjs [--sin-build]
 *
 * Salida en paquete-salida/: paquete.bin (cifrado), version.txt y resumen.json.
 * La clave NUNCA se escribe en disco ni en el repositorio: la pasada nocturna la lee del
 * entorno del proyecto "enfermera24" en Hostinger (ver docs/DESPLIEGUE.md).
 *
 * Formato de paquete.bin: "E24\x01" (4 bytes) + IV (12) + etiqueta GCM (16) + cifrado.
 * Dentro: VERSION, api/{main.js, worker.js, package.json, package-lock.json, migraciones/},
 * web/, panel/, deploy/{Caddyfile, arranque.sh}.
 */
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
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

const clave = Buffer.from(process.env.E24_PAQUETE_CLAVE ?? '', 'hex');
if (clave.length !== 32) {
  console.error('Falta E24_PAQUETE_CLAVE (64 caracteres hex). Ver docs/DESPLIEGUE.md.');
  process.exit(1);
}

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
  entryPoints: { main: join(apiDir, 'dist/main.js'), worker: join(apiDir, 'dist/worker.js') },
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
  while (!existsSync(join(dir, 'package.json')) || JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== dep) {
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
sh('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: join(trabajo, 'api') });

// 2. Estáticos y despliegue.
cpSync(join(raiz, 'apps/web/dist'), join(trabajo, 'web'), { recursive: true });
cpSync(join(raiz, 'apps/admin/dist'), join(trabajo, 'panel'), { recursive: true });
mkdirSync(join(trabajo, 'deploy'));
for (const f of ['Caddyfile', 'arranque.sh']) cpSync(join(raiz, 'deploy', f), join(trabajo, 'deploy', f));
writeFileSync(join(trabajo, 'VERSION'), version + '\n');
writeFileSync(join(trabajo, 'api/VERSION'), version + '\n');

// 3. Comprimir y cifrar.
const tgz = execFileSync('tar', ['-czf', '-', '--owner=0', '--group=0', '-C', trabajo, '.'], { maxBuffer: 1 << 30 });
const iv = randomBytes(12);
const cifrador = createCipheriv('aes-256-gcm', clave, iv);
const cifrado = Buffer.concat([cifrador.update(tgz), cifrador.final()]);
const paquete = Buffer.concat([Buffer.from('E24\x01', 'latin1'), iv, cifrador.getAuthTag(), cifrado]);
writeFileSync(join(salida, 'paquete.bin'), paquete);
writeFileSync(join(salida, 'version.txt'), version + '\n');
const resumen = {
  version,
  commit: sha,
  sucio,
  bytes: paquete.length,
  sha256: createHash('sha256').update(paquete).digest('hex'),
  dependencias: runtimePkg.dependencies,
};
writeFileSync(join(salida, 'resumen.json'), JSON.stringify(resumen, null, 2) + '\n');
rmSync(trabajo, { recursive: true, force: true });
console.log(`paquete ${version}: ${(paquete.length / 1024).toFixed(0)} KB${sucio ? ' (OJO: árbol con cambios sin commit)' : ''}`);
