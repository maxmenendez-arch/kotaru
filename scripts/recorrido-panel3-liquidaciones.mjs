// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel3-liquidaciones.mjs <carpeta para capturas>
// Recorrido de las liquidaciones de la semana en la pestaña «Finanzas» del panel 3 (F1-34, D-62) a 360 px,
// normal y con letra al 200 %, con la API simulada y datos sintéticos: saldos en palabras, liquidar con
// confirmación (cancelar no paga), el aviso de lo pagado, la fila ya liquidada con su comprobante en PDF y
// el certificado de ingresos; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const YO = '00000000-0000-4000-8000-0000000000f1';
const MAYRA = '00000000-0000-4000-8000-0000000000b1';
const YANET = '00000000-0000-4000-8000-0000000000b2';
const ASIENTO = '00000000-0000-4000-8000-0000000000e9';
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
const fila = (o) => ({
  porPagar: 0,
  retenido: 0,
  disponible: 0,
  deuda: 0,
  liquidable: 0,
  liquidadaEstaSemana: false,
  asientoId: null,
  ...o,
});
for (const escala of [1, 2]) {
  let mayra = fila({
    prestadorId: MAYRA,
    nombre: 'Mayra Pérez',
    porPagar: 12500,
    retenido: 2500,
    disponible: 10000,
    deuda: 1500,
    liquidable: 8500,
  });
  const yanet = fila({ prestadorId: YANET, nombre: 'Yanet Núñez', porPagar: 3000, retenido: 3000 });
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES', acceptDownloads: true });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo')) return json({ usuarioId: YO, roles: ['finanzas'], mfa: true });
    if (m === 'GET' && u.pathname.endsWith('/reembolsos')) return json([]);
    if (m === 'GET' && u.pathname.includes('/conciliaciones')) return json([]);
    if (m === 'GET' && u.pathname.endsWith('/liquidaciones/propuesta')) {
      llamadas.push('propuesta');
      return json({ semana: '2026-12-07', prestadores: [mayra, yanet] });
    }
    if (m === 'POST' && u.pathname.endsWith('/liquidaciones')) {
      llamadas.push(`liquidar:${JSON.parse(r.request().postData() ?? '{}').prestadorId === MAYRA ? 'mayra' : 'otra'}`);
      mayra = {
        ...mayra,
        porPagar: 4000,
        disponible: 0,
        deuda: 0,
        liquidable: 0,
        liquidadaEstaSemana: true,
        asientoId: ASIENTO,
      };
      return json({ semana: '2026-12-07', asientoId: ASIENTO, pagado: 8500, compensado: 1500, repetida: false });
    }
    if (m === 'GET' && (u.pathname.endsWith('/comprobante') || u.pathname.endsWith('/certificado'))) {
      llamadas.push(
        `${u.pathname.endsWith('/comprobante') ? 'comprobante' : 'certificado'}:${u.searchParams.get('idioma')}`,
      );
      return r.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 sintético' });
    }
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Finanzas', exact: true }).click();
  await p.getByText('Liquidaciones de la semana').waitFor();
  await p.getByText('Mayra Pérez · A pagar ahora: 85.00 USD').waitFor();
  await falta(p, 'Semana del lunes 2026-12-07', escala);
  await falta(p, 'Deuda de efectivo: 15.00 USD', escala);
  await falta(p, 'Yanet Núñez · Nada que pagar todavía', escala);
  await desborde(p, 'lista', escala);
  await p.screenshot({ path: `${SAL}/panel3-liquidaciones-${escala * 100}.png`, fullPage: true });
  // Cancelar no paga.
  await p.getByRole('button', { name: 'Liquidar 85.00 USD' }).click();
  await falta(p, '¿Pagar 85.00 USD a Mayra Pérez?', escala);
  await p.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await p.getByRole('button', { name: 'Liquidar 85.00 USD' }).click();
  await desborde(p, 'confirmar', escala);
  await p.getByRole('button', { name: 'Sí, pagar' }).click();
  await p.getByText('Pagado a Mayra Pérez: 85.00 USD; deuda de efectivo compensada: 15.00 USD.').waitFor();
  await p.getByText('Mayra Pérez · ✓ Liquidada esta semana').waitFor();
  const comprobante = p.waitForEvent('download');
  await p.getByRole('button', { name: 'Descargar el comprobante (PDF)' }).click();
  if ((await comprobante).suggestedFilename() !== 'comprobante-00000000.pdf') {
    console.log('FALLO: nombre del comprobante');
    fallos++;
  }
  await p.getByText('Descarga lista: comprobante-00000000.pdf.').waitFor();
  const cert = p.waitForEvent('download');
  await p
    .getByRole('button', { name: /Certificado de ingresos \d{4} \(PDF\)/ })
    .first()
    .click();
  await cert;
  await desborde(p, 'liquidada', escala);
  await ctx.close();
}
await b.close();
const esperado = ['propuesta', 'liquidar:mayra', 'propuesta', 'comprobante:es', 'certificado:es'].join(',');
const vistas = llamadas.join(',');
if (vistas !== `${esperado},${esperado}`) {
  console.log(`FALLO: llamadas ${vistas}`);
  fallos++;
}
console.log(fallos ? `${fallos} fallos` : 'recorrido panel 3: liquidaciones, sin fallos ni desbordes (100 % y 200 %)');
process.exit(fallos ? 1 : 0);
