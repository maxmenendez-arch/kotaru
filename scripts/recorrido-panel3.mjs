// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel3.mjs <carpeta para capturas>
// Recorrido del panel 3 (F1-34) a 360 px, normal y con letra al 200 %, con la API simulada y datos sintéticos:
// la pestaña «Indicadores» muestra los diez indicadores de la especificación con su cifra, su estado en palabras
// y su meta; cambiar el periodo vuelve a pedirlos; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const ind = (clave, unidad, meta, valor, estado, extra = {}) => ({ clave, unidad, meta, valor, estado, ...extra });
const informe = {
  desde: '2026-11-11T22:00:00.000Z',
  hasta: '2026-12-11T22:00:00.000Z',
  calculadoEn: '2026-12-11T22:00:00.000Z',
  indicadores: [
    ind('recompra60', 'fraccion', { tipo: 'minimo', valor: 0.4 }, 2 / 3, 'cumple', { numerador: 2, denominador: 3 }),
    ind('cobertura', 'fraccion', { tipo: 'minimo', valor: 0.95 }, 0.75, 'no_cumple', { numerador: 3, denominador: 4 }),
    ind('equidad', 'fraccion', { tipo: 'maximo', valor: 0.15 }, 1 / 3, 'no_cumple', { denominador: 2 }),
    ind('tiempoAsignacion', 'minutos', { tipo: 'maximo', valor: 30, estricta: true }, 25, 'cumple', { denominador: 2 }),
    ind('puntualidad', 'fraccion', { tipo: 'minimo', valor: 0.95 }, 0.5, 'no_cumple', { numerador: 1, denominador: 2 }),
    ind('noPresentados', 'fraccion', { tipo: 'maximo', valor: 0.02, estricta: true }, 1 / 3, 'no_cumple', {
      numerador: 1,
      denominador: 3,
    }),
    ind('sustitucionATiempo', 'fraccion', { tipo: 'minimo', valor: 0.9 }, null, 'sin_datos', {
      numerador: 0,
      denominador: 0,
    }),
    ind('calificacionMedia', 'nota', { tipo: 'minimo', valor: 4.6 }, 4.5, 'no_cumple', { denominador: 2 }),
    ind('pagoTarjeta', 'fraccion', { tipo: 'sube' }, 16 / 21, 'cumple', {
      numerador: 16000,
      denominador: 21000,
      anterior: 0,
    }),
    ind('fugaEstimada', 'pares', { tipo: 'baja' }, 1, 'no_cumple', { denominador: 2, anterior: 0 }),
  ],
};
const b = await chromium.launch();
let fallos = 0;
const pedidos = [];
for (const escala of [1, 2]) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES' });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo')) return json({ usuarioId: 'u', roles: ['finanzas'], mfa: true });
    if (u.pathname.endsWith('/panel/indicadores')) {
      const dias = (Date.parse(u.searchParams.get('hasta')) - Date.parse(u.searchParams.get('desde'))) / 86_400_000;
      pedidos.push(Math.round(dias));
      return json(informe);
    }
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Indicadores', exact: true }).click();
  await p.getByText('Recompra a 60 días').waitFor();
  for (const texto of [
    'Cobertura',
    'Equidad',
    'Tiempo de asignación',
    'Puntualidad',
    'No presentados',
    'Sustitución a tiempo',
    'Calificación media',
    'Pago con tarjeta',
    'Fuga estimada',
    '3 de 4',
    'Meta: menos de 30 min',
    'Sin datos suficientes',
  ]) {
    if (!(await p.getByText(texto).count())) {
      console.log(`FALLO: no se ve «${texto}» al ${escala * 100}%`);
      fallos++;
    }
  }
  await p.getByLabel('Periodo').selectOption('7');
  await p.waitForTimeout(300);
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  if (w > 360) {
    console.log(`FALLO desborde indicadores al ${escala * 100}%: ${w}px`);
    fallos++;
  }
  await p.screenshot({ path: `${SAL}/panel3-indicadores-${escala * 100}.png`, fullPage: true });
  await ctx.close();
}
await b.close();
if (pedidos.join(',') !== '30,7,30,7') {
  console.log(`FALLO: periodos pedidos ${pedidos.join(',')}`);
  fallos++;
}
console.log(
  fallos ? `${fallos} fallos` : 'recorrido panel 3: indicadores visibles, sin fallos ni desbordes (100 % y 200 %)',
);
process.exit(fallos ? 1 : 0);
