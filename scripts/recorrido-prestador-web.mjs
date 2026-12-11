// Uso: (cd apps/mobile-prestador && CI=1 npx expo start --web --port 8099) y luego
//   node scripts/recorrido-prestador-web.mjs <carpeta para capturas>
// Recorrido de la app del prestador (F1-35) en el simulador web de Expo, a 360 px con letra al 100 % y al 200 %
// (React Native Web fija la letra en px, así que el 200 % se emula como el zoom del navegador: 180 px de ancho),
// con la API simulada y datos sintéticos: entrar con código (demo), ofertas con cuenta atrás que baja,
// rechazar envía el motivo, agenda agrupada por día, sin desbordes y sin errores en la consola.
/* global document */
// Playwright no es dependencia del repo: viene instalado en el entorno de las pasadas.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv[2] ?? '.';
const URL_APP = process.env.URL_APP ?? 'http://localhost:8099';
const fallos = [];
const comprobar = (ok, que) => {
  if (!ok) fallos.push(que);
  console.log(`${ok ? 'ok ' : 'MAL'} ${que}`);
};

const navegador = await chromium.launch();
for (const zoom of [1, 2]) {
  const pag = await navegador.newPage({
    viewport: { width: 360 / zoom, height: 760 / zoom },
    deviceScaleFactor: zoom,
    locale: 'es-CU',
  });
  const errores = [];
  pag.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
  pag.on('pageerror', (x) => errores.push(String(x)));
  const enviados = [];
  const ahora = Date.now();
  await pag.route('**/api/v1/**', async (ruta) => {
    const req = ruta.request();
    const camino = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const json = (estado, cuerpo) =>
      ruta.fulfill({
        status: estado,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        body: JSON.stringify(cuerpo),
      });
    if (req.method() === 'OPTIONS')
      return ruta.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    if (req.method() === 'POST') enviados.push([camino, req.postDataJSON?.() ?? null]);
    if (camino === '/auth/codigo')
      return json(202, { enviado: true, canal: 'email', expiraEnSegundos: 600, codigoDemo: '123456' });
    if (camino === '/auth/verificar')
      return json(200, { acceso: 'acceso-sintetico', renovacion: 'renovacion-sintetica' });
    if (camino === '/ofertas')
      return json(200, [
        {
          id: 'o1',
          solicitudId: 's1',
          venceEn: new Date(ahora + 9 * 60_000).toISOString(),
          inicio: '2026-12-12T13:00:00Z',
          fin: '2026-12-12T17:00:00Z',
          servicio: 'acompanamiento',
          modalidad: 'por_horas',
          municipio: 'Plaza de la Revolución',
          urgente: false,
          sexoPaciente: 'F',
          edadPaciente: 84,
        },
        {
          id: 'o2',
          solicitudId: 's2',
          venceEn: new Date(ahora + 90_000).toISOString(),
          inicio: '2026-12-11T20:00:00Z',
          fin: '2026-12-11T23:00:00Z',
          servicio: 'acompanamiento',
          modalidad: 'por_horas',
          municipio: 'Centro Habana',
          urgente: true,
          sexoPaciente: 'M',
          edadPaciente: 77,
        },
      ]);
    if (camino.startsWith('/ofertas/')) return json(200, { ok: true });
    if (camino === '/prestadores/yo/agenda')
      return json(200, [
        {
          id: 't1',
          inicio: new Date(ahora + 2 * 3600_000).toISOString(),
          fin: new Date(ahora + 6 * 3600_000).toISOString(),
          servicio: 'acompanamiento',
          servicioNombre: { 'es-CU': 'Acompañamiento de prueba', en: 'Test companionship' },
          estado: 'confirmado',
          municipio: 'Plaza de la Revolución',
          direccion: 'Calle Ficticia 123, Vedado',
        },
        {
          id: 't2',
          inicio: new Date(ahora + 50 * 3600_000).toISOString(),
          fin: new Date(ahora + 54 * 3600_000).toISOString(),
          servicio: 'acompanamiento',
          estado: 'asignado',
        },
      ]);
    return json(404, { error: 'no_encontrado' });
  });
  await pag.goto(URL_APP, { waitUntil: 'networkidle' });
  // Devuelve los elementos que se salen por la derecha (vacío = sin desbordes).
  const desborda = () =>
    pag.evaluate(() => {
      const ancho = document.documentElement.clientWidth;
      return [...document.querySelectorAll('body *')]
        .filter((x) => x.getBoundingClientRect().right > ancho + 1)
        .slice(0, 3)
        .map(
          (x) => `${x.tagName}:${(x.textContent ?? '').slice(0, 25)}:${Math.round(x.getBoundingClientRect().right)}`,
        );
    });

  await pag.getByLabel('Tu teléfono o email').fill('prestador@demo.enfermera24.com');
  await pag.getByRole('button', { name: 'Enviar código' }).click();
  await pag.getByText('123456').first().waitFor();
  await pag.getByLabel('Escribe el código').fill('123456');
  await pag.getByRole('button', { name: 'Entrar', exact: true }).click();
  await pag
    .getByText(/Vence en \d+:/)
    .first()
    .waitFor();
  const antes = await pag
    .getByText(/Vence en \d+:/)
    .first()
    .textContent();
  await pag.waitForTimeout(2100);
  const despues = await pag
    .getByText(/Vence en \d+:/)
    .first()
    .textContent();
  comprobar(antes !== despues, `zoom ${zoom}: la cuenta atrás baja (${antes} → ${despues})`);
  comprobar((await pag.getByText('Urgente').count()) === 1, `zoom ${zoom}: la urgente que vence antes va primero`);
  await pag.screenshot({ path: `${SAL}/prestador-ofertas-${zoom}.png`, fullPage: true });
  const dOfertas = await desborda();
  comprobar(dOfertas.length === 0, `zoom ${zoom}: ofertas sin desbordes ${dOfertas.join(' | ')}`);

  await pag.getByRole('button', { name: 'Rechazar' }).first().click();
  await pag.getByRole('button', { name: 'Me queda muy lejos' }).click();
  await pag.waitForTimeout(300);
  const rechazo = enviados.find(([c]) => c.endsWith('/rechazar'));
  comprobar(
    rechazo?.[0] === '/ofertas/o2/rechazar' && rechazo?.[1]?.motivo === 'distancia',
    `zoom ${zoom}: rechazar envía el motivo`,
  );

  await pag.getByRole('button', { name: 'Agenda' }).click();
  await pag.getByText('Calle Ficticia 123, Vedado').waitFor();
  comprobar((await pag.getByText('Hoy', { exact: true }).count()) === 1, `zoom ${zoom}: la agenda agrupa por día`);
  comprobar(
    (await pag.getByText('Acompañamiento de prueba', { exact: true }).count()) === 1,
    `zoom ${zoom}: la agenda muestra el nombre del servicio`,
  );
  await pag.screenshot({ path: `${SAL}/prestador-agenda-${zoom}.png`, fullPage: true });
  const dAgenda = await desborda();
  comprobar(dAgenda.length === 0, `zoom ${zoom}: agenda sin desbordes ${dAgenda.join(' | ')}`);
  comprobar(
    errores.length === 0,
    `zoom ${zoom}: sin errores en la consola${errores.length ? ': ' + errores.join(' | ') : ''}`,
  );
  await pag.close();
}
await navegador.close();
if (fallos.length) {
  console.error(`${fallos.length} comprobaciones fallaron`);
  process.exit(1);
}
