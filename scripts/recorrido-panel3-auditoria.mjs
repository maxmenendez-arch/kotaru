// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel3-auditoria.mjs <carpeta para capturas>
// Recorrido del panel 3 (F1-34, D-63) a 360 px, normal y con letra al 200 %, con la API simulada y datos sintéticos:
// la pestaña «Auditoría» (solo administración) lista las entradas con los datos sensibles tapados y la cadena en
// palabras; filtrar por entidad vuelve a pedir la lista; un rango de días al revés se rechaza sin pedir nada;
// «Ver más antiguas» trae la página siguiente con el cursor; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const ACTOR = '7f1c2d3e-0000-4000-8000-000000000001';
const entrada = (id, accion, entidad, entidadId, valorNuevo, extra = {}) => ({
  id,
  creadoEn: new Date(Date.parse('2026-12-11T15:00:00Z') + id * 60_000).toISOString(),
  actorId: ACTOR,
  actorRol: 'coordinador',
  accion,
  entidad,
  entidadId,
  valorAnterior: null,
  valorNuevo,
  ip: null,
  hash: `${String(id).padStart(2, '0')}cdef012345`,
  hashAnterior: null,
  integra: true,
  ...extra,
});
const pagina1 = {
  elementos: [
    entrada(5, 'liquidar', 'liquidacion', 'a-1', { prestadorId: 'p-1', pagadoCentavos: 12000 }),
    entrada(4, 'aprobar', 'reembolso', 'r-1', { nota: 'conforme' }),
  ],
  siguiente: 4,
};
const pagina2 = {
  elementos: [
    entrada(3, 'pedir', 'reembolso', 'r-1', { importeCentavos: 7550 }),
    entrada(
      1,
      'alta_por_telefono',
      'solicitud',
      '9a8b7c6d-0000-4000-8000-000000000002',
      { clienteId: 'c-1', motivo: 'llamó la hija', telefono: '•••' },
      { ip: '200.55.x.x', integra: false },
    ),
  ],
  siguiente: null,
};
const b = await chromium.launch();
let fallos = 0;
const pedidos = [];
const falla = (m) => {
  console.log(`FALLO: ${m}`);
  fallos++;
};
for (const escala of [1, 2]) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES' });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo')) return json({ usuarioId: 'u', roles: ['administrador'], mfa: true });
    if (u.pathname.endsWith('/auditoria/opciones'))
      return json({ entidades: ['liquidacion', 'reembolso', 'solicitud'], acciones: ['aprobar', 'liquidar', 'pedir'] });
    if (u.pathname.endsWith('/auditoria')) {
      pedidos.push(u.search);
      if (u.searchParams.get('entidad') === 'reembolso')
        return json({ elementos: [pagina1.elementos[1], pagina2.elementos[0]], siguiente: null });
      return json(u.searchParams.get('antesDe') === '4' ? pagina2 : pagina1);
    }
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Auditoría', exact: true }).click();
  await p.getByText('Mostrando 2 entradas').waitFor();
  for (const texto of [
    'liquidar',
    'aprobar',
    'por coordinador (7f1c2d3e…)',
    'Cadena íntegra',
    'Después: nota: conforme',
  ])
    if (!(await p.getByText(texto, { exact: false }).count())) falla(`no se ve «${texto}» al ${escala * 100}%`);

  await p.getByRole('button', { name: 'Ver más antiguas' }).click();
  await p.getByText('Mostrando 4 entradas').waitFor();
  for (const texto of ['telefono: •••', 'IP 200.55.x.x', 'El contenido no coincide con su hash'])
    if (!(await p.getByText(texto, { exact: false }).count())) falla(`no se ve «${texto}» al ${escala * 100}%`);
  const w1 = await p.evaluate(() => document.documentElement.scrollWidth);
  if (w1 > 360) falla(`desborde de la lista al ${escala * 100}%: ${w1}px`);
  await p.screenshot({ path: `${SAL}/panel3-auditoria-${escala * 100}.png`, fullPage: true });

  // Rango al revés: aviso y ninguna petición nueva.
  const antes = pedidos.length;
  await p.getByLabel('Desde el día').fill('2026-12-11');
  await p.getByLabel('Hasta el día').fill('2026-12-01');
  await p.getByRole('button', { name: 'Filtrar' }).click();
  await p.getByText('no puede ser anterior').waitFor();
  if (pedidos.length !== antes) falla('el rango al revés pidió la lista');

  await p.getByLabel('Desde el día').fill('');
  await p.getByLabel('Hasta el día').fill('');
  await p.getByLabel('Sobre qué').selectOption('reembolso');
  await p.getByRole('button', { name: 'Filtrar' }).click();
  await p.getByText('Mostrando 2 entradas').waitFor();
  if (await p.locator('.lista-auditoria').getByText('liquidar', { exact: true }).count())
    falla('el filtro por entidad no se aplicó');
  const w2 = await p.evaluate(() => document.documentElement.scrollWidth);
  if (w2 > 360) falla(`desborde con filtros al ${escala * 100}%: ${w2}px`);
  await p.screenshot({ path: `${SAL}/panel3-auditoria-filtro-${escala * 100}.png`, fullPage: true });
  await ctx.close();
}
await b.close();
const esperado = ['?limite=50', '?limite=50&antesDe=4', '?entidad=reembolso&limite=50'];
if (pedidos.join('|') !== [...esperado, ...esperado].join('|')) falla(`peticiones ${pedidos.join(' | ')}`);
console.log(
  fallos
    ? `${fallos} fallos`
    : 'recorrido panel 3: auditoría con datos tapados, páginas y filtros, sin fallos ni desbordes (100 % y 200 %)',
);
process.exit(fallos ? 1 : 0);
