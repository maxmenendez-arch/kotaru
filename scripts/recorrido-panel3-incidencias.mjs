// Uso: (cd apps/admin && pnpm build && npx vite preview --port 4417) y luego
//   node scripts/recorrido-panel3-incidencias.mjs <carpeta para capturas>
// Recorrido de la pestaña «Incidencias» del panel 3 (F1-34) a 360 px, normal y con letra al 200 %, con la API
// simulada y datos sintéticos: la lista dice tipo, gravedad, estado y plazo en palabras; el detalle muestra lo
// contado y las evidencias; tomar, añadir una nota y resolver llaman a la API; sin desbordes.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const ID = '00000000-0000-4000-8000-0000000000a1';
const base = {
  id: ID,
  turnoId: '00000000-0000-4000-8000-0000000000b1',
  solicitudId: '00000000-0000-4000-8000-0000000000c1',
  tipo: 'acoso',
  gravedad: 'critica',
  estado: 'abierta',
  reportanteRol: 'cliente',
  suspensionPreventiva: true,
  responderAntes: new Date(Date.now() - 30 * 60_000).toISOString(),
  primeraRespuestaEn: null,
  vencida: true,
  resolucion: null,
  resueltaEn: null,
  creadaEn: new Date(Date.now() - 150 * 60_000).toISOString(),
  descripcion: 'Texto sintético de prueba: la persona dice que recibió un trato inadecuado durante el turno de noche.',
};
const otra = {
  ...base,
  id: `${ID.slice(0, -1)}2`,
  tipo: 'retraso',
  gravedad: 'normal',
  suspensionPreventiva: false,
  vencida: false,
  responderAntes: new Date(Date.now() + 20 * 3_600_000).toISOString(),
};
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
  let detalle = { ...base, resolucionNota: null, evidencias: [] };
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-ES' });
  const p = await ctx.newPage();
  await p.addInitScript(() => sessionStorage.setItem('e24.panel.renovacion', 'r'));
  await p.route('**/api/v1/**', async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const json = (d, s = 200) => r.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(d) });
    if (u.pathname.endsWith('/auth/renovar')) return json({ acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/yo')) return json({ usuarioId: 'u', roles: ['soporte'], mfa: true });
    if (m === 'GET' && u.pathname.endsWith('/incidencias')) {
      llamadas.push(`lista${u.search}`);
      return json([base, otra]);
    }
    if (m === 'GET' && u.pathname.endsWith(`/incidencias/${ID}`)) return json(detalle);
    if (m === 'POST' && u.pathname.endsWith(`/incidencias/${ID}/tomar`)) {
      llamadas.push('tomar');
      detalle = { ...detalle, estado: 'en_revision', primeraRespuestaEn: new Date().toISOString() };
      return json(detalle);
    }
    if (m === 'POST' && u.pathname.endsWith(`/incidencias/${ID}/evidencias`)) {
      const c = r.request().postDataJSON();
      llamadas.push(`nota:${c.tipo}`);
      detalle = {
        ...detalle,
        evidencias: [
          ...detalle.evidencias,
          {
            id: 'e1',
            tipo: 'nota',
            referencia: null,
            nota: c.nota,
            agregadaPor: 'u',
            creadaEn: new Date().toISOString(),
          },
        ],
      };
      return json({ id: 'e1' }, 201);
    }
    if (m === 'POST' && u.pathname.endsWith(`/incidencias/${ID}/resolver`)) {
      const c = r.request().postDataJSON();
      llamadas.push(`resolver:${c.resolucion}`);
      detalle = {
        ...detalle,
        estado: 'resuelta',
        resolucion: c.resolucion,
        resolucionNota: c.nota,
        resueltaEn: new Date().toISOString(),
      };
      return json(detalle);
    }
    return json({ error: 'no_simulado' }, 503);
  });
  await p.goto('http://localhost:4417/');
  if (escala === 2) await p.addStyleTag({ content: 'html{font-size:200%}' });
  await p.getByRole('button', { name: 'Incidencias', exact: true }).click();
  await p.getByText('Acoso · Crítica · Abierta').waitFor();
  await falta(p, 'Llegó tarde · Normal · Abierta', escala);
  await falta(p, 'Vencida: había que responder', escala);
  await desborde(p, 'lista', escala);
  await p.screenshot({ path: `${SAL}/panel3-incidencias-lista-${escala * 100}.png`, fullPage: true });
  await p.getByRole('button', { name: 'Ver la incidencia' }).first().click();
  await p.getByText('Texto sintético de prueba').waitFor();
  await p.getByRole('button', { name: 'Tomar la incidencia' }).click();
  await p.getByText('Tomada: cuenta como primera respuesta.').waitFor();
  await p.getByLabel('Nota para las evidencias').fill('Llamé a las dos partes (sintético).');
  await p.getByRole('button', { name: 'Añadir la nota' }).click();
  await p.getByText('Nota añadida.').waitFor();
  await falta(p, 'Llamé a las dos partes (sintético).', escala);
  await p.getByRole('button', { name: 'Resolver', exact: true }).click();
  await falta(p, 'Elige una resolución.', escala);
  await p.getByLabel('Resolución').selectOption('advertencia');
  await p.getByLabel('Qué se decidió y por qué').fill('Advertencia por escrito (sintético).');
  await desborde(p, 'detalle', escala);
  await p.screenshot({ path: `${SAL}/panel3-incidencias-detalle-${escala * 100}.png`, fullPage: true });
  await p.getByRole('button', { name: 'Resolver', exact: true }).click();
  await p.getByText('Nota de la resolución').waitFor();
  await falta(p, 'Advertencia por escrito (sintético).', escala);
  if (await p.getByRole('button', { name: 'Tomar la incidencia' }).count()) {
    console.log(`FALLO: sigue el botón de tomar tras resolver al ${escala * 100}%`);
    fallos++;
  }
  await p.getByRole('button', { name: 'Volver a la lista' }).click();
  await p.getByLabel('Mostrar').selectOption('resuelta');
  await p.waitForTimeout(300);
  await ctx.close();
}
await b.close();
// Cada acción vuelve a pedir la lista para que esté al día al volver.
const esperado = [
  'lista?abiertas=1',
  'tomar',
  'lista?abiertas=1',
  'nota:nota',
  'lista?abiertas=1',
  'resolver:advertencia',
  'lista?abiertas=1',
  'lista?estado=resuelta',
].join(',');
const vistas = llamadas.join(',');
if (vistas !== `${esperado},${esperado}`) {
  console.log(`FALLO: llamadas ${vistas}`);
  fallos++;
}
console.log(fallos ? `${fallos} fallos` : 'recorrido panel 3: incidencias, sin fallos ni desbordes (100 % y 200 %)');
process.exit(fallos ? 1 : 0);
