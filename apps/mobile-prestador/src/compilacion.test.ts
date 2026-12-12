import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Configuración de compilación del APK (F1-37, D-66) y la comprobación de scripts/comprobar-apk.mjs.
// Sin tipos de Node en esta app (como almacen-sqlite.test.ts): los módulos de Node se cargan con import dinámico.
type Fs = {
  mkdtempSync(p: string): string;
  readFileSync(p: string, c: 'utf8'): string;
  rmSync(p: string, o: { recursive: boolean; force: boolean }): void;
  writeFileSync(p: string, d: Uint8Array | string): void;
};
type Path = { join(...p: string[]): string; dirname(p: string): string };
type Proceso = { execFileSync(c: string, a: string[], o: object): string };
const nodo = async <T>(m: string): Promise<T> => (await import(/* @vite-ignore */ m)) as T;

let fs: Fs;
let path: Path;
let proceso: Proceso;
let raiz: string;
let app: string;
let temporal: string;
let script: string;
let execPath: string;

beforeAll(async () => {
  fs = await nodo<Fs>('node:fs');
  path = await nodo<Path>('node:path');
  proceso = await nodo<Proceso>('node:child_process');
  const { fileURLToPath } = await nodo<{ fileURLToPath(u: string): string }>('node:url');
  const { tmpdir } = await nodo<{ tmpdir(): string }>('node:os');
  execPath = (await nodo<{ default: { execPath: string } }>('node:process')).default.execPath;
  app = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  raiz = path.join(app, '..', '..');
  script = path.join(raiz, 'scripts', 'comprobar-apk.mjs');
  temporal = fs.mkdtempSync(path.join(tmpdir(), 'e24-apk-'));
});
afterAll(() => fs.rmSync(temporal, { recursive: true, force: true }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cargar = (): Promise<any> => import(/* @vite-ignore */ script);

/** ZIP mínimo sin comprimir (el lector solo mira el directorio central). */
function zip(nombres: string[]): Uint8Array {
  const partes: Uint8Array[] = [];
  const centrales: Uint8Array[] = [];
  let desplazamiento = 0;
  const cabecera = (largo: number, campos: Array<[number, number, 2 | 4]>) => {
    const b = new Uint8Array(largo);
    const v = new DataView(b.buffer);
    for (const [pos, valor, ancho] of campos) {
      if (ancho === 4) v.setUint32(pos, valor, true);
      else v.setUint16(pos, valor, true);
    }
    return b;
  };
  for (const nombre of nombres) {
    const n = new TextEncoder().encode(nombre);
    const datos = new TextEncoder().encode('x');
    partes.push(
      cabecera(30, [
        [0, 0x04034b50, 4],
        [18, 1, 4],
        [22, 1, 4],
        [26, n.length, 2],
      ]),
      n,
      datos,
    );
    centrales.push(
      cabecera(46, [
        [0, 0x02014b50, 4],
        [20, 1, 4],
        [24, 1, 4],
        [28, n.length, 2],
        [42, desplazamiento, 4],
      ]),
      n,
    );
    desplazamiento += 30 + n.length + datos.length;
  }
  const largoDir = centrales.reduce((t, b) => t + b.length, 0);
  const fin = cabecera(22, [
    [0, 0x06054b50, 4],
    [8, nombres.length, 2],
    [10, nombres.length, 2],
    [12, largoDir, 4],
    [16, desplazamiento, 4],
  ]);
  const todo = [...partes, ...centrales, fin];
  const salida = new Uint8Array(todo.reduce((t, b) => t + b.length, 0));
  let i = 0;
  for (const b of todo) {
    salida.set(b, i);
    i += b.length;
  }
  return salida;
}

function ejecutar(ruta?: string): { codigo: number; salida: string } {
  try {
    const salida = proceso.execFileSync(execPath, ruta ? [script, ruta] : [script], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { codigo: 0, salida };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { codigo: err.status, salida: `${err.stdout}${err.stderr}` };
  }
}

const basico = ['AndroidManifest.xml', 'classes.dex', 'classes2.dex', 'resources.arsc'];
const libs = (abi: string) => [`lib/${abi}/libhermes.so`, `lib/${abi}/libsqlcipher.so`];

describe('comprobación del APK', () => {
  it('el límite es menos de 30 MB y solo arm64-v8a y armeabi-v7a', async () => {
    const m = await cargar();
    const nombres = [...basico, ...libs('arm64-v8a'), ...libs('armeabi-v7a')];
    expect(m.LIMITE_APK_BYTES).toBe(30_000_000);
    expect(m.problemasApk({ bytes: 29_999_999, nombres })).toEqual([]);
    expect(m.problemasApk({ bytes: 30_000_000, nombres })).toEqual(['pesa 30.0 MB: el límite es menos de 30 MB']);
    expect(m.problemasApk({ bytes: 1000, nombres: [...nombres, ...libs('x86_64'), ...libs('x86')] })).toEqual([
      'trae arquitecturas que no hacen falta: x86, x86_64',
    ]);
    expect(m.problemasApk({ bytes: 1000, nombres: ['hola.txt'] })).toEqual([
      'no trae AndroidManifest.xml: no parece un APK',
      'no trae classes.dex: no parece un APK',
    ]);
    expect(m.abisDe([...libs('armeabi-v7a'), ...libs('arm64-v8a'), 'assets/lib/x.so'])).toEqual([
      'arm64-v8a',
      'armeabi-v7a',
    ]);
  });

  it('lee las entradas de un ZIP de verdad y el script sale con 0, 1 o 2', async () => {
    const m = await cargar();
    const bueno = path.join(temporal, 'bueno.apk');
    fs.writeFileSync(bueno, zip([...basico, ...libs('arm64-v8a'), ...libs('armeabi-v7a'), 'res/raw/ñandú.txt']));
    expect(m.entradasZip(bueno)).toContain('res/raw/ñandú.txt');
    const ok = ejecutar(bueno);
    expect(ok.codigo).toBe(0);
    expect(ok.salida).toContain('arquitecturas: arm64-v8a, armeabi-v7a');
    expect(ok.salida).toContain('✓ cumple');

    const gordo = path.join(temporal, 'gordo.apk');
    fs.writeFileSync(gordo, zip([...basico, ...libs('arm64-v8a'), ...libs('x86_64')]));
    const mal = ejecutar(gordo);
    expect(mal.codigo).toBe(1);
    expect(mal.salida).toContain('x86_64');

    const roto = path.join(temporal, 'roto.apk');
    fs.writeFileSync(roto, 'esto no es un zip');
    expect(ejecutar(roto).codigo).toBe(2);
    expect(ejecutar(path.join(temporal, 'no-existe.apk')).codigo).toBe(2);
    expect(ejecutar().codigo).toBe(2);
  });
});

describe('configuración de compilación', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leer = (archivo: string): any => JSON.parse(fs.readFileSync(path.join(app, archivo), 'utf8'));
  const plugin = (nombre: string) =>
    leer('app.json').expo.plugins.find((p: string | [string, unknown]) => (Array.isArray(p) ? p[0] : p) === nombre);

  it('el perfil «apk» de EAS compila un APK de release para Apklis y la descarga directa', () => {
    const eas = leer('eas.json');
    expect(eas.build.apk.android.buildType).toBe('apk');
    expect(eas.build.apk.android.gradleCommand).toBe(':app:assembleRelease');
    expect(eas.build.apk.developmentClient).toBeUndefined();
    expect(eas.cli.appVersionSource).toBe('local');
  });

  it('Android: paquete, versión y permisos que no hacen falta bloqueados', () => {
    const { android } = leer('app.json').expo;
    expect(android.package).toBe('com.enfermera24.prestador');
    expect(Number.isInteger(android.versionCode) && android.versionCode >= 1).toBe(true);
    expect(android.allowBackup).toBe(false);
    expect(android.blockedPermissions).toEqual(
      expect.arrayContaining(['android.permission.RECORD_AUDIO', 'android.permission.SYSTEM_ALERT_WINDOW']),
    );
  });

  it('para que pese menos de 30 MB: dos arquitecturas, minificado y recursos recortados; SQLCipher se mantiene', async () => {
    const m = await cargar();
    const [, opciones] = plugin('expo-build-properties');
    expect(opciones.android.buildArchs).toEqual(m.ABIS_PERMITIDAS);
    expect(opciones.android.enableMinifyInReleaseBuilds).toBe(true);
    expect(opciones.android.enableShrinkResourcesInReleaseBuilds).toBe(true);
    expect(plugin('expo-sqlite')[1].useSQLCipher).toBe(true);
    expect(plugin('expo-secure-store')).toBe('expo-secure-store');
  });
});
