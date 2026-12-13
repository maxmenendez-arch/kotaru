// Uso: (cd apps/web && pnpm build && npx vite preview --port 4173) y luego
//   node scripts/recorrido-pedir-3g.mjs [carpeta para capturas] [--nuevo]
// Con --nuevo (F1-45) mide a un cliente nuevo: entra con el código de un solo uso (esperando el
// SMS), añade a la persona que recibe el cuidado y después pide y paga igual que sin la opción.
// Criterio de F1-30: pedir y pagar en menos de 3 minutos con 3G simulada. Teléfono de 360 px,
// red «3G lenta» de Chrome (400 kbit/s, 2 s de ida y vuelta, también para la API simulada) y
// una persona que lee unos segundos cada pantalla y escribe despacio. Termina al llegar a la
// pasarela de pago (simulada). Sale con 1 si tarda 3 minutos o más o si algo desborda.
/* global document */
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const SAL = process.argv.slice(2).find((a) => !a.startsWith('--'));
const NUEVO = process.argv.includes('--nuevo');
const ESPERA_SMS_MS = 20000; // lo que tarda en llegar el SMS con el código (supuesto de F1-45)
const LEER_MS = 4000; // lo que tarda alguien en leer y decidir cada pantalla
const TECLA_MS = 120; // escribir despacio en el teléfono

const catalogo = [
  {
    codigo: 'cuidados_basicos_enfermeria',
    nombre: 'Cuidados básicos de enfermería',
    descripcion: 'Signos vitales, medicación indicada, curas sencillas',
    modalidades: ['visita', 'turno_8', 'turno_12', 'turno_24', 'plan_7'],
    admiteUrgente: true,
  },
  {
    codigo: 'cuidado_adulto_mayor',
    nombre: 'Cuidado de adulto mayor',
    descripcion: 'Compañía, aseo, comidas, movilización',
    modalidades: ['turno_8', 'turno_12', 'turno_24', 'plan_7', 'plan_15', 'plan_30'],
    admiteUrgente: true,
  },
];
const cotizacion = {
  urgente: false,
  precio: { totalCentavos: 5400, referenciaCup: null },
  formasPago: {
    tarjeta: { disponible: true },
    efectivo: { disponible: false, motivo: 'duracion_excede_efectivo', variables: { horas: 8 } },
  },
  politicaCancelacion: [
    { masDeHoras: 24, cargo: 0 },
    { masDeHoras: 3, cargo: 0.5 },
    { masDeHoras: 0, cargo: 1 },
  ],
};

(async () => {
  const navegador = await chromium.launch();
  const ctx = await navegador.newContext({ viewport: { width: 360, height: 740 }, locale: 'es-CU' });
  const page = await ctx.newPage();
  const fallos = [];
  page.on('pageerror', (e) => fallos.push(`error de página: ${e.message}`));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 2000,
    downloadThroughput: (400 * 1024) / 8,
    uploadThroughput: (400 * 1024) / 8,
  });
  // Sin --nuevo ya entró antes (renovación guardada): se mide pedir y pagar, no el código de acceso.
  if (!NUEVO) await ctx.addInitScript(() => globalThis.localStorage.setItem('e24.renovacion', 'r'));
  let hayPaciente = !NUEVO;
  const pedidas = [];
  await page.route('**/api/v1/**', async (route) => {
    const u = new URL(route.request().url());
    const m = route.request().method();
    const j = (s, b) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
    pedidas.push(`${m} ${u.pathname}`);
    // Las respuestas simuladas no pasan por la red emulada: se les da la latencia de la 3G lenta.
    await new Promise((r) => setTimeout(r, 2000));
    if (u.pathname.endsWith('/auth/renovar')) return j(200, { acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/auth/codigo')) return j(200, {});
    if (u.pathname.endsWith('/auth/verificar')) return j(200, { acceso: 'a', renovacion: 'r' });
    if (u.pathname.endsWith('/pacientes') && m === 'POST') {
      hayPaciente = true;
      return j(201, { id: 'p1' });
    }
    if (u.pathname.endsWith('/invitaciones')) return j(200, []);
    if (u.pathname.endsWith('/pacientes'))
      return j(200, hayPaciente ? [{ id: 'p1', nombre: 'Caridad', anioNacimiento: 1944, sexo: 'mujer' }] : []);
    if (u.pathname.endsWith('/catalogo')) return j(200, catalogo);
    if (u.pathname.endsWith('/solicitudes') && m === 'GET') return j(200, []);
    if (u.pathname.endsWith('/solicitudes/cotizar') || u.pathname.endsWith('/solicitudes/formas-pago'))
      return j(200, cotizacion);
    if (u.pathname.endsWith('/solicitudes') && m === 'POST') return j(201, { id: 's1', estado: 'borrador' });
    if (u.pathname.endsWith('/confirmar')) return j(200, { estado: 'pendiente_pago', requiereLlamada: false });
    if (u.pathname.endsWith('/s1/pago'))
      return j(200, { pagoId: 'g1', estado: 'pendiente', url: 'http://127.0.0.1:4173/api/v1/pagos/simulado/x1' });
    if (u.pathname.includes('/pagos/simulado/'))
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Pasarela de pago SIMULADA</h1>' });
    return j(404, { error: 'no' });
  });
  let n = 0;
  const pantalla = async (nombre) => {
    const ancho = await page.evaluate(() => document.documentElement.scrollWidth);
    if (ancho > 360) fallos.push(`${nombre}: desborda (${ancho} px)`);
    if (SAL) await page.screenshot({ path: `${SAL}/pedir-${++n}-${nombre}.png`, fullPage: true });
    await page.waitForTimeout(LEER_MS);
  };
  const escribir = (etiqueta, texto) => page.getByLabel(etiqueta).pressSequentially(texto, { delay: TECLA_MS });

  const t0 = Date.now();
  await page.goto('http://127.0.0.1:4173/app', { timeout: 120_000 });
  if (NUEVO) {
    await page.getByLabel(/^Tu teléfono o email/).waitFor({ timeout: 120_000 });
    await pantalla('entrar');
    await escribir(/^Tu teléfono o email/, '52345678');
    await page.getByRole('button', { name: 'Enviar código' }).click();
    await page.getByLabel(/^Escribe el código/).waitFor({ timeout: 60_000 });
    await page.waitForTimeout(ESPERA_SMS_MS);
    await pantalla('codigo');
    await escribir(/^Escribe el código/, '482913');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('button', { name: /Añadir una persona/ }).waitFor({ timeout: 60_000 });
    await pantalla('inicio-vacio');
    await page.getByRole('button', { name: /Añadir una persona/ }).click();
    await escribir(/^Nombre y apellidos/, 'Caridad Pérez');
    await escribir(/^Año de nacimiento/, '1944');
    await page.getByLabel(/^Sexo/).selectOption('mujer');
    await page.getByLabel(/^Movilidad/).selectOption('con_ayuda');
    await pantalla('persona');
    await page.getByRole('button', { name: 'Guardar' }).click();
  }
  await page.getByRole('button', { name: 'Pedir un cuidado', exact: true }).waitFor({ timeout: 120_000 });
  if (NUEVO)
    await page
      .getByText(/Caridad/)
      .first()
      .waitFor({ timeout: 60_000 });
  await pantalla('inicio');
  await page.getByRole('button', { name: 'Pedir un cuidado', exact: true }).click();
  await page.getByText('Cuidados básicos de enfermería').waitFor({ timeout: 60_000 });
  await pantalla('que');
  await page.getByText('Cuidados básicos de enfermería').click();
  await pantalla('para-quien');
  await page.getByRole('button', { name: /Caridad/ }).click();
  await page.getByText(/Precio cerrado: 54,00 USD/).waitFor({ timeout: 60_000 });
  await page.getByLabel('Tipo de servicio').selectOption('turno_12');
  await pantalla('cuando');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await escribir(/^Calle/, 'Calle 23');
  await escribir(/^Número/, '456');
  await escribir(/^Entre la calle/, 'L');
  await escribir(/^y la calle/, 'M');
  await page.getByLabel(/^Municipio/).selectOption('Plaza de la Revolución');
  await pantalla('donde');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.getByText('Si cancelas').waitFor({ timeout: 60_000 });
  await pantalla('resumen');
  await page.getByRole('button', { name: 'Confirmar y pagar con tarjeta' }).click();
  await page.waitForURL('**/pagos/simulado/**', { timeout: 120_000 });
  const segundos = (Date.now() - t0) / 1000;
  await navegador.close();

  const orden = pedidas.filter((p) => /POST .*\/solicitudes(\/s1\/(confirmar|pago))?$/.test(p));
  if (
    orden.join(' | ') !==
    'POST /api/v1/solicitudes | POST /api/v1/solicitudes/s1/confirmar | POST /api/v1/solicitudes/s1/pago'
  )
    fallos.push(`orden de llamadas inesperado: ${orden.join(' | ')}`);
  if (NUEVO && !pedidas.includes('POST /api/v1/pacientes')) fallos.push('no se guardó la persona');
  if (segundos >= 180) fallos.push(`tardó ${segundos.toFixed(0)} s (límite 180 s)`);
  const que = NUEVO ? 'cliente nuevo (código, persona, pedir y pagar)' : 'pedir y pagar';
  const extra = NUEVO ? ` y ${ESPERA_SMS_MS / 1000} s de espera del SMS` : '';
  console.log(
    `${que} con 3G lenta: ${segundos.toFixed(1)} s (con ${LEER_MS / 1000} s de lectura por pantalla${extra})`,
  );
  if (fallos.length) {
    console.error(fallos.join('\n'));
    process.exit(1);
  }
})();
