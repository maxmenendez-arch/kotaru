// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel3-finanzas.mjs <carpeta para capturas>
// Recorrido de la pestaña «Finanzas» del panel 3 (F1-34) a 360 px, normal y con letra al 200 %, con la API
// simulada y datos sintéticos: la lista dice importe, estado y origen en palabras; quien lo pidió no puede
// aprobarlo; aprobar pide nota; pedir un reembolso valida y avisa si espera otra aprobación; el efectivo sin
// confirmar se ve con su prestadora; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const YO = '00000000-0000-4000-8000-0000000000f1';
const OTRA = '00000000-0000-4000-8000-0000000000f2';
const SOLICITUD = '00000000-0000-4000-8000-0000000000c1';
const base = {
  id: '00000000-0000-4000-8000-0000000000a1',
  solicitudId: SOLICITUD,
  origen: 'manual',
  importeCentavos: 4500,
  motivo: 'Texto sintético: la prestadora llegó una hora tarde y la familia pidió que se le devuelva parte.',
  estado: 'pendiente_aprobacion',
  dobleAprobacion: true,
  solicitadoPor: OTRA,
  aprobadoPor: null,
  notaResolucion: null,
  creadoEn: new Date(Date.now() - 90 * 60_000).toISOString(),
  resueltoEn: null,
};
const propio = { ...base, id: `${base.id.slice(0, -1)}2`, importeCentavos: 6000, solicitadoPor: YO };
const b = await chromium.launch();
let fallos = 0;
const llamadas = [];
let efectivo = 0;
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
  let lista = [base, propio];
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES' });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo')) return json({ usuarioId: YO, roles: ['finanzas', 'coordinador'], mfa: true });
    if (m === 'GET' && u.pathname.endsWith('/reembolsos')) {
      llamadas.push(`lista${u.search}`);
      const estado = u.searchParams.get('estado');
      return json(estado ? lista.filter((x) => x.estado === estado) : lista);
    }
    if (m === 'POST' && u.pathname.endsWith(`/reembolsos/${base.id}/aprobar`)) {
      llamadas.push(`aprobar:${r.request().postDataJSON().nota.length > 4}`);
      lista = lista.map((x) =>
        x.id === base.id ? { ...x, estado: 'ejecutado', aprobadoPor: YO, resueltoEn: new Date().toISOString() } : x,
      );
      return json({ id: base.id, estado: 'ejecutado' });
    }
    if (m === 'POST' && u.pathname.endsWith('/reembolsos')) {
      const c = r.request().postDataJSON();
      llamadas.push(`pedir:${c.importeCentavos}`);
      return json(
        { id: 'n1', estado: 'pendiente_aprobacion', requiereDobleAprobacion: true, umbralCentavos: 5000 },
        201,
      );
    }
    if (m === 'GET' && u.pathname.endsWith('/efectivo/pendientes')) {
      efectivo++;
      return json([
        {
          turnoId: '00000000-0000-4000-8000-0000000000b1',
          solicitudId: SOLICITUD,
          moneda: 'CUP',
          importeMoneda: 12000,
          marcadoEn: new Date(Date.now() - 3 * 3_600_000).toISOString(),
          prestador: 'Mayra Sintética',
        },
      ]);
    }
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Finanzas', exact: true }).click();
  await p.getByText('45.00 USD · Esperando segunda aprobación').waitFor();
  await falta(p, '60.00 USD · Esperando segunda aprobación', escala);
  await falta(p, 'Lo pediste tú: tiene que aprobarlo otra persona.', escala);
  await falta(p, 'Mayra Sintética · 12000.00 CUP', escala);
  if ((await p.getByRole('button', { name: 'Aprobar y ejecutar' }).count()) !== 1) {
    console.log(`FALLO: debería haber un solo «Aprobar» (el ajeno) al ${escala * 100}%`);
    fallos++;
  }
  await desborde(p, 'lista', escala);
  await p.screenshot({ path: `${SAL}/panel3-finanzas-lista-${escala * 100}.png`, fullPage: true });
  await p.getByRole('button', { name: 'Aprobar y ejecutar' }).click();
  await falta(p, 'Escribe al menos 5 letras.', escala);
  await p.getByLabel('Nota para aprobar o rechazar').fill('Comprobado con la familia (sintético).');
  await p.getByRole('button', { name: 'Aprobar y ejecutar' }).click();
  await p.getByText('Reembolso aprobado y ejecutado.').waitFor();
  if ((await p.getByText('45.00 USD').count()) !== 0) {
    console.log(`FALLO: el aprobado sigue en «Esperando aprobación» al ${escala * 100}%`);
    fallos++;
  }
  await p.getByRole('button', { name: 'Pedir el reembolso' }).click();
  await falta(p, 'Pega el identificador completo de la solicitud.', escala);
  await falta(p, 'Escribe un importe mayor que cero, con hasta dos decimales.', escala);
  await p.getByLabel('Identificador de la solicitud').fill(SOLICITUD);
  await p.getByLabel('Importe en USD').fill('75,50');
  await p.getByLabel('Motivo').fill('Turno sin prestadora (sintético).');
  await p.getByRole('button', { name: 'Pedir el reembolso' }).click();
  await p.getByText('Reembolso de 75.50 USD pedido. Pasa de 50.00 USD').waitFor();
  await desborde(p, 'formulario', escala);
  await p.screenshot({ path: `${SAL}/panel3-finanzas-pedir-${escala * 100}.png`, fullPage: true });
  await p.getByLabel('Mostrar').selectOption('ejecutado');
  await p.getByText('45.00 USD · Ejecutado').waitFor();
  await ctx.close();
}
await b.close();
// Aprobar y pedir vuelven a pedir la lista para que esté al día.
const esperado = [
  'lista?estado=pendiente_aprobacion',
  'aprobar:true',
  'lista?estado=pendiente_aprobacion',
  'pedir:7550',
  'lista?estado=pendiente_aprobacion',
  'lista?estado=ejecutado',
].join(',');
const vistas = llamadas.join(',');
if (vistas !== `${esperado},${esperado}` || efectivo !== 2) {
  console.log(`FALLO: llamadas ${vistas}; efectivo ${efectivo}`);
  fallos++;
}
console.log(fallos ? `${fallos} fallos` : 'recorrido panel 3: finanzas, sin fallos ni desbordes (100 % y 200 %)');
process.exit(fallos ? 1 : 0);
