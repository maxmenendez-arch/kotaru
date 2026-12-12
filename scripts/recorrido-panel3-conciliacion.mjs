// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel3-conciliacion.mjs <carpeta para capturas>
// Recorrido de la conciliación con la pasarela en la pestaña «Finanzas» del panel 3 (F1-34, D-61) a 360 px,
// normal y con letra al 200 %, con la API simulada y datos sintéticos: alertas sin ver con su tipo en
// palabras, conciliaciones que cuadran y con diferencias, cada diferencia en palabras, repetir un día
// (nunca futuro) y la lista se vuelve a pedir; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const YO = '00000000-0000-4000-8000-0000000000f1';
const PAGO = '00000000-0000-4000-8000-0000000000c9';
const hace = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const b = await chromium.launch();
let fallos = 0;
const llamadas = [];
const falta = async (p, texto, escala) => {
  if (!(await p.getByText(texto).count())) {
    console.log(`FALLO: no se ve «${texto}» al ${escala * 100}%`);
    fallos++;
  }
};
const desborde = async (p, donde, escala) => {
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  if (w > 360) {
    console.log(`FALLO desborde ${donde} al ${escala * 100}%: ${w}px`);
    fallos++;
  }
};
for (const escala of [1, 2]) {
  let lista = [
    {
      id: 'c1',
      fecha: '2026-12-10',
      proveedor: 'simulada',
      revisados: 7,
      diferencias: 2,
      estado: 'con_diferencias',
      creadoEn: hace(14),
      detalle: [
        { pagoId: PAGO, tipo: 'importe', detalle: { nuestro: 4500, pasarela: 4000 } },
        { pagoId: PAGO, tipo: 'sin_asiento', detalle: { importe: 4500 } },
      ],
    },
    {
      id: 'c2',
      fecha: '2026-12-09',
      proveedor: 'simulada',
      revisados: 5,
      diferencias: 0,
      estado: 'cuadra',
      creadoEn: hace(38),
      detalle: [],
    },
  ];
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES' });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo')) return json({ usuarioId: YO, roles: ['finanzas'], mfa: true });
    if (m === 'GET' && u.pathname.endsWith('/reembolsos')) return json([]);
    if (m === 'GET' && u.pathname.endsWith('/conciliaciones/alertas')) {
      llamadas.push('alertas');
      return json([
        {
          id: 'a1',
          tipo: 'conciliacion',
          referencia: 'simulada:2026-12-10',
          mensaje: 'Conciliación del 2026-12-10: 2 diferencia(s) en 7 pago(s)',
          creadaEn: hace(14),
        },
        { id: 'a2', tipo: 'sos', referencia: 'x', mensaje: 'SOS en el turno (sintético)', creadaEn: hace(1) },
      ]);
    }
    if (m === 'GET' && u.pathname.endsWith('/conciliaciones')) {
      llamadas.push('lista');
      return json(lista);
    }
    if (m === 'POST' && u.pathname.endsWith('/conciliaciones')) {
      const fecha = u.searchParams.get('fecha');
      llamadas.push(`conciliar:${fecha}`);
      lista = [{ ...lista[0], id: 'c3', fecha, revisados: 4, diferencias: 0, estado: 'cuadra', detalle: [] }, ...lista];
      return json({ id: 'c3', fecha, proveedor: 'simulada', revisados: 4, diferencias: 0, estado: 'cuadra' });
    }
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Finanzas', exact: true }).click();
  await p.getByText('Conciliación con la pasarela').waitFor();
  await p.getByText('2026-12-10 · simulada · ⚠ Con diferencias').waitFor();
  await falta(p, '2026-12-09 · simulada · ✓ Cuadra', escala);
  await falta(p, '7 pagos revisados · 2 diferencias', escala);
  await falta(p, 'El importe no coincide: aquí 45.00 USD, en la pasarela 40.00 USD.', escala);
  await falta(p, 'Cobro de 45.00 USD sin asiento en el libro.', escala);
  await falta(p, '⚠ Conciliación con diferencias ·', escala);
  await falta(p, '⚠ SOS ·', escala);
  await desborde(p, 'lista', escala);
  await p.screenshot({ path: `${SAL}/panel3-conciliacion-${escala * 100}.png`, fullPage: true });
  // Un día futuro no se manda.
  await p.getByLabel('Día', { exact: true }).fill('2099-01-01');
  await p.getByRole('button', { name: 'Conciliar ese día' }).click();
  await falta(p, 'Elige un día de hoy o anterior.', escala);
  await p.getByLabel('Día', { exact: true }).fill('2026-12-08');
  await p.getByRole('button', { name: 'Conciliar ese día' }).click();
  await p.getByText('Conciliación del 2026-12-08: 4 pagos revisados, 0 diferencias.').waitFor();
  await p.getByText('2026-12-08 · simulada · ✓ Cuadra').waitFor();
  await desborde(p, 'repetir', escala);
  await ctx.close();
}
await b.close();
const esperado = ['lista', 'alertas', 'conciliar:2026-12-08', 'lista', 'alertas'].join(',');
const vistas = llamadas.join(',');
if (vistas !== `${esperado},${esperado}`) {
  console.log(`FALLO: llamadas ${vistas}`);
  fallos++;
}
console.log(fallos ? `${fallos} fallos` : 'recorrido panel 3: conciliación, sin fallos ni desbordes (100 % y 200 %)');
process.exit(fallos ? 1 : 0);
